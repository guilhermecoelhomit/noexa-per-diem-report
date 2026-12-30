// The manager's screen (spec §6).
//   approvals.create({document, window, PDFLib, memory?, open?}) ->
//     {start, chooseFolder, reopen, reload, add(files), approve(index), setSignature(file), idle()}
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./sheet.js"), require("./memory.js"), require("./folder.js"), require("./pdf.js"));
  } else {
    var T = root.Timesheet;
    T.approvals = factory(T.sheet, T.memory, T.folder, T.pdf);
  }
})(typeof self !== "undefined" ? self : this, function (sheet, memory, folder, pdf) {
  "use strict";
  var DONE = "Approved", MAX_SIGNATURE = 2 * 1024 * 1024, KEY = "signature";

  function dataUrl(win, bytes) {
    var text = "";
    for (var i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return "data:image/png;base64," + win.btoa(text);
  }

  // redrawn as PNG (the one format the approval embeds), at most 800 px wide so that the browser can keep it
  async function redraw(win, file) {
    var image = await win.createImageBitmap(file), canvas = win.document.createElement("canvas");
    var scale = Math.min(1, 800 / image.width, 400 / image.height);
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  }

  async function readFile(PDFLib, entry) {
    var file = await entry.getFile(), bytes = new Uint8Array(await file.arrayBuffer()), sheetFile = await pdf.read(PDFLib, bytes);
    return { bytes: bytes, data: sheetFile.data, approved: sheetFile.approved, modified: file.lastModified };
  }

  // what has been approved, by content: a correction is pending again, whatever its name
  async function approvedSheets(PDFLib, dir) {
    var keys = new Set();
    try {
      var done = await dir.getDirectoryHandle(DONE);
      for await (var entry of done.values()) {
        if (entry.kind !== "file" || !/\.pdf$/i.test(entry.name)) continue;
        try {
          var file = await readFile(PDFLib, entry);
          if (file.approved) keys.add(JSON.stringify(file.data));
        } catch (e) { /* empty, broken or not one of ours: it approves nothing */ }
      }
    } catch (e) { /* nothing approved yet */ }
    return keys;
  }

  // a correction takes the place of what came before it, for the same consultant, month, customer and project
  function latest(list) {
    function key(d) { return JSON.stringify([d.consultant, d.year, d.month, d.customer, d.project]); }
    return list.filter(function (item) {
      return !list.some(function (other) {
        return other !== item && other.data.correction && key(other.data) === key(item.data) &&
          (other.modified > item.modified || (other.modified === item.modified && !item.data.correction));
      });
    });
  }

  // -> the timesheets of the folder still to be approved, by name
  async function pending(PDFLib, dir) {
    var list = [], done = await approvedSheets(PDFLib, dir);
    for await (var entry of dir.values()) {
      if (entry.kind !== "file" || !/\.pdf$/i.test(entry.name)) continue;
      try {
        var file = await readFile(PDFLib, entry);
        if (!file.approved && !done.has(JSON.stringify(file.data))) {
          list.push({ name: entry.name, bytes: file.bytes, data: file.data, modified: file.modified, inFolder: true });
        }
      } catch (e) { /* not one of ours, or not readable */ }
    }
    return latest(list).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }

  function create(o) {
    var doc = o.document, win = o.window, PDFLib = o.PDFLib, store = o.memory || memory.create(win);
    var ask = o.confirm || function (text) { return win.confirm(text); };
    var openUrl = o.open || function (url) { win.location.href = url; };
    var dir = null, found = [], dropped = [], items = [], shown = null, work = Promise.resolve();
    function $(id) { return doc.getElementById(id); }
    function make(tag, parent, props) {
      var node = doc.createElement(tag);
      Object.keys(props || {}).forEach(function (k) { node[k] = props[k]; });
      parent.appendChild(node);
      return node;
    }
    function note(text, bad) {
      $("note").textContent = text;
      $("note").classList.toggle("bad", !!bad);
    }
    // one thing at a time, whatever is clicked
    function queue(action) {
      work = work.then(action).catch(function () { note("Something went wrong. Reload the page and try again.", true); });
      return work;
    }

    function preview(item) {
      if (shown) win.URL.revokeObjectURL(shown);
      shown = win.URL.createObjectURL(new win.Blob([item.signed || item.bytes], { type: "application/pdf" }));
      $("preview").src = shown;
      $("preview-card").hidden = false;
    }

    function render() {
      items = dropped.concat(found);
      var body = $("list"), signed = !!store.get(KEY);
      body.textContent = "";
      items.forEach(function (item, i) {
        var tr = make("tr", body), d = item.data;
        var who = make("td", tr, { textContent: d.consultant });
        make("div", who, { className: "count", textContent: item.name + (item.modified ? " · " + new Date(item.modified).toLocaleDateString("pt-PT") : "") });
        if (d.correction) make("span", who, { className: "tag", textContent: "Correction" });
        make("td", tr, { textContent: sheet.MONTHS[d.month - 1] + " " + d.year });
        make("td", tr, { textContent: d.total });
        var actions = make("td", tr);
        make("button", actions, { type: "button", textContent: "View" }).addEventListener("click", function () { preview(item); });
        if (item.signed) {
          make("button", actions, { type: "button", className: "primary", textContent: "Email Finance" })
            .addEventListener("click", function () { queue(function () { return email(item); }); });
          make("button", actions, { type: "button", textContent: "Undo approval" })
            .addEventListener("click", function () { queue(function () { return undo(item); }); });
        } else {
          make("button", actions, { type: "button", className: "primary", textContent: "Approve", disabled: !signed,
            title: signed ? "" : "Upload your signature first" }).addEventListener("click", function () { approve(i); });
        }
      });
      $("empty").hidden = items.length > 0;
      var image = store.get(KEY);
      $("sig-img").hidden = !image;
      if (image) $("sig-img").src = image;
      $("sig-none").hidden = !!image;
      $("btn-sig-delete").hidden = !image;
      $("btn-sig").textContent = image ? "Change signature" : "Upload signature";
    }

    function clearPreview() {
      if (shown) win.URL.revokeObjectURL(shown);
      shown = null;
      $("preview").removeAttribute("src");
      $("preview-card").hidden = true;
    }

    async function scan() {
      var list = [];
      clearPreview();
      try {
        list = await pending(PDFLib, dir);
      } catch (e) {
        note("The folder could not be read. Choose it again.", true);
      }
      // what was approved in this visit stays on screen for the email
      var approved = found.filter(function (item) { return item.signed; });
      found = approved.concat(list);
      render();
    }

    async function useFolder(handle) {
      dir = handle;
      found = [];
      $("btn-folder").textContent = "My folder: " + dir.name;
      $("btn-reload").hidden = false;
      $("btn-reopen").hidden = true;
      await scan();
    }

    async function chooseFolder() {
      var handle;
      try {
        handle = await win.showDirectoryPicker({ mode: "readwrite", id: "timesheet-approvals" });
      } catch (e) {
        if (!e || e.name !== "AbortError") note("The folder could not be opened.", true);
        return;
      }
      await store.saveFolder("approvals", handle);
      note("");
      await queue(function () { return useFolder(handle); });
    }

    async function reopen() {
      if (!dir || !(await folder.allowed(dir, "readwrite"))) return note("The folder was not opened.", true);
      note("");
      await queue(function () { return useFolder(dir); });
    }

    function reload() {
      return queue(function () { return dir ? scan() : (clearPreview(), render()); });
    }

    function add(files) {
      return queue(async function () {
        var refused = [];
        for (var i = 0; i < files.length; i++) {
          try {
            var bytes = new Uint8Array(await files[i].arrayBuffer());
            var sheetFile = await pdf.read(PDFLib, bytes);
            if (sheetFile.approved) throw new Error("Already approved.");
            dropped.push({ bytes: bytes, data: sheetFile.data,
              name: sheet.fileName(sheetFile.data.consultant, sheetFile.data.year, sheetFile.data.month) });
          } catch (e) {
            refused.push(files[i].name + ": " + e.message);
          }
        }
        note(refused.join(" "), refused.length > 0);
        render();
      });
    }

    function approve(index) {
      var item = items[index], signature = store.get(KEY);
      return queue(async function () {
        if (!item || item.signed || !signature) return;
        var png = Uint8Array.from(win.atob(signature.split(",")[1]), function (c) { return c.charCodeAt(0); });
        var signed = await pdf.approve(PDFLib, item.bytes, png);
        if (item.inFolder) {
          try {
            if (!(await folder.allowed(dir, "readwrite"))) throw new Error("denied");
            var done = await dir.getDirectoryHandle(DONE, { create: true });
            item.savedAs = await folder.writeNew(done, item.name, signed);
            note("✓ Approved and saved to " + DONE + ": " + item.savedAs);
          } catch (e) {
            note("Could not save to " + DONE + ". Nothing was approved: try again.", true);
            return;
          }
        } else {
          await folder.save(win, signed, item.name);
          note("✓ Approved and downloaded: " + item.name);
        }
        item.signed = signed;
        render();
        preview(item);
      });
    }

    // takes back an approval of this visit; an email already sent cannot be taken back
    async function undo(item) {
      if (!item.signed || !ask("Undo this approval? An email already sent stays sent.")) return;
      if (item.inFolder) {
        try {
          if (!(await folder.allowed(dir, "readwrite"))) throw new Error("denied");
          await (await dir.getDirectoryHandle(DONE)).removeEntry(item.savedAs);
        } catch (e) {
          if (!e || e.name !== "NotFoundError") return note("The approved file could not be removed. Nothing was undone.", true);
        }
      }
      item.signed = item.savedAs = null;
      clearPreview();
      note(item.inFolder ? "Approval undone." : "Approval undone. Delete the downloaded copy yourself.");
      render();
    }

    async function email(item) {
      await folder.save(win, item.signed, item.savedAs || item.name);
      var mail = sheet.email(item.data.consultant, item.data.year, item.data.month);
      openUrl("mailto:" + mail.to + "?subject=" + encodeURIComponent(mail.subject) +
        "&body=" + encodeURIComponent(mail.body.replace(/\n/g, "\r\n")));
      note("Drag the downloaded PDF into the email before sending.");
    }

    async function setSignature(file) {
      $("sig-error").textContent = "";
      try {
        if (file.size > MAX_SIGNATURE) throw new Error("big");
        var bytes = new Uint8Array(await file.arrayBuffer()), url;
        if (bytes[0] === 0x89 && bytes[1] === 0x50) url = dataUrl(win, bytes);
        else if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("not an image");
        if (o.shrink) url = await o.shrink(file);
        else if (win.createImageBitmap) url = await redraw(win, file);
        if (!url) throw new Error("cannot be converted");
        await (await PDFLib.PDFDocument.create()).embedPng(url); // refuses a broken file now, not at approval
        store.set(KEY, url);
        if (store.get(KEY) !== url) throw new Error("not stored");
      } catch (e) {
        $("sig-error").textContent = "The signature must be a PNG or JPEG image of up to 2 MB.";
      }
      render();
    }

    async function start() {
      $("btn-sig").addEventListener("click", function () { $("sig-file").click(); });
      $("sig-file").addEventListener("change", function () {
        if ($("sig-file").files[0]) setSignature($("sig-file").files[0]);
        $("sig-file").value = "";
      });
      $("btn-sig-delete").addEventListener("click", function () { store.remove(KEY); render(); });
      $("btn-add").addEventListener("click", function () { $("pdf-file").click(); });
      $("pdf-file").addEventListener("change", function () {
        add(Array.from($("pdf-file").files));
        $("pdf-file").value = "";
      });
      doc.addEventListener("dragover", function (event) { event.preventDefault(); });
      doc.addEventListener("drop", function (event) {
        event.preventDefault();
        if (event.dataTransfer && event.dataTransfer.files.length) add(Array.from(event.dataTransfer.files));
      });
      $("btn-folder").addEventListener("click", chooseFolder);
      $("btn-reopen").addEventListener("click", reopen);
      $("btn-reload").addEventListener("click", reload);
      render();
      if (typeof win.showDirectoryPicker !== "function") return;
      $("btn-folder").hidden = false;
      var remembered = await store.loadFolder("approvals");
      if (!remembered) return;
      dir = remembered;
      var granted = !dir.queryPermission || (await dir.queryPermission({ mode: "readwrite" })) === "granted";
      if (granted) await queue(function () { return useFolder(remembered); });
      else {
        $("btn-reopen").textContent = "Reopen folder: " + dir.name;
        $("btn-reopen").hidden = false;
      }
    }

    return { start: start, chooseFolder: chooseFolder, reopen: reopen, reload: reload, add: add, approve: approve,
      setSignature: setSignature, idle: function () { return work; } };
  }

  return { create: create, pending: pending };
});
