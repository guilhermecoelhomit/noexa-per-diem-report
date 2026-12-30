// The consultant's screen (spec §3 and §5).
//   consultant.create({document, window, today, PDFLib, fontkit, memory?}) -> {start, chooseFolder, generate}
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./sheet.js"), require("./calendar.js"), require("./memory.js"), require("./folder.js"), require("./pdf.js"));
  } else {
    var T = root.Timesheet;
    T.consultant = factory(T.sheet, T.calendar, T.memory, T.folder, T.pdf);
  }
})(typeof self !== "undefined" ? self : this, function (sheet, calendar, memory, folder, pdf) {
  "use strict";
  var FIELDS = ["customer", "project", "consultant", "representative", "position", "manager"];

  function create(o) {
    var doc = o.document, win = o.window, store = o.memory || memory.create(win);
    var months = {}, current, dir = null, busy = false, typed = false;
    function $(id) { return doc.getElementById(id); }
    function make(tag, parent, props) {
      var node = doc.createElement(tag);
      Object.keys(props || {}).forEach(function (k) { node[k] = props[k]; });
      parent.appendChild(node);
      return node;
    }
    function header() {
      var out = {};
      FIELDS.forEach(function (f) { out[f] = $("f-" + f).value; });
      out.correction = $("f-correction").checked;
      return out;
    }
    function dmy(iso) { return iso.slice(8) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4); }
    function message(text, bad) {
      $("done").textContent = text;
      $("done").classList.toggle("bad", !!bad);
    }

    function refresh() {
      $("total").textContent = sheet.total(current);
      var missing = sheet.issues(header(), current);
      $("missing").textContent = missing.length > 2 ? missing.slice(0, 2).join(" ") + " (+" + (missing.length - 2) + " more)" : missing.join(" ");
      $("btn-generate").disabled = busy || missing.length > 0;
    }

    // a field of the grid: what is typed goes to the sheet; Tab on an empty one takes the grey suggestion
    function input(cell, row, key, className, max) {
      var node = make("input", cell, { className: "fld " + className, value: row[key], placeholder: sheet.suggestion(row)[key],
        maxLength: max, autocomplete: "off" });
      node.setAttribute("aria-label", (key === "hours" ? "Hours of day " : "Activities of day ") + row.day);
      node.addEventListener("input", function () { row[key] = node.value; typed = true; message(""); refresh(); });
      node.addEventListener("keydown", function (event) {
        if (event.key !== "Tab" || event.shiftKey || node.value !== "" || !node.placeholder) return;
        node.value = row[key] = node.placeholder;
        typed = true;
        refresh();
      });
    }

    function render() {
      var body = $("days");
      body.textContent = "";
      current.rows.forEach(function (row) {
        var tr = make("tr", body, { className: row.kind === "work" ? "" : "off" });
        make("td", tr, { textContent: row.day });
        make("td", tr, { textContent: row.weekday + " " + dmy(row.date).slice(0, 5), title: row.kind === "holiday" ? "Holiday" : "" });
        input(make("td", tr), row, "hours", "h", 5);
        input(make("td", tr), row, "activity", "a", 120);
      });
      $("period").textContent = dmy(current.rows[0].date) + " - " + dmy(current.rows[current.rows.length - 1].date);
      $("date").textContent = dmy(calendar.lastBusinessDay(current.year, current.month));
      refresh();
    }

    function select() {
      var year = Number($("year").value), month = Number($("month").value), key = year + "-" + month;
      current = months[key] || (months[key] = sheet.create(year, month));
      message("");
      render();
    }

    function folderLabel() {
      $("btn-folder").textContent = dir ? "Manager folder: " + dir.name : "Choose manager folder";
    }

    async function chooseFolder() {
      try {
        dir = await win.showDirectoryPicker({ mode: "readwrite", id: "timesheet-manager" });
      } catch (e) {
        if (!e || e.name !== "AbortError") message("The folder could not be opened.", true);
        return;
      }
      await store.saveFolder("manager", dir);
      folderLabel();
    }

    async function generate() {
      if (busy || sheet.issues(header(), current).length) return;
      busy = true;
      refresh();
      message("");
      // what is on screen now, whatever is changed while the browser asks
      var month = current, fields = header();
      try {
        // asked first: the browser only grants it right after the click
        var target = dir, allowed = target ? await folder.allowed(target, "readwrite") : false;
        var data = sheet.data(fields, month);
        var bytes = await pdf.build(o.PDFLib, o.fontkit, data);
        var name = sheet.fileName(data.consultant, data.year, data.month, data.correction);
        var written = null;
        if (allowed) {
          try { written = await folder.writeNew(target, name, bytes); } catch (e) { /* said below */ }
        }
        // the consultant always keeps a copy, still to be approved
        await folder.save(win, bytes, written || name);
        typed = false;
        if (written) message("✓ Sent for approval to " + target.name + ". Your copy was downloaded: " + written);
        else if (target) message("Could not save to " + target.name + ". The PDF was downloaded: send it to your manager.", true);
        else message("✓ PDF downloaded: " + name);
      } catch (e) {
        message("The PDF could not be generated. Reload the page and try again.", true);
      } finally {
        busy = false;
        refresh();
      }
    }

    async function start() {
      sheet.MONTHS.forEach(function (name, i) { make("option", $("month"), { value: i + 1, textContent: name }); });
      var now = o.today.getFullYear();
      [now - 1, now, now + 1].forEach(function (y) { make("option", $("year"), { value: y, textContent: y }); });
      $("month").value = String(o.today.getMonth() + 1);
      $("year").value = String(now);
      FIELDS.forEach(function (f) {
        var node = $("f-" + f);
        node.value = store.get(f) || node.defaultValue;
        node.addEventListener("input", function () { store.set(f, node.value); message(""); refresh(); });
      });
      // a correction is said for one month, each time
      ["month", "year"].forEach(function (id) { $(id).addEventListener("change", function () { $("f-correction").checked = false; }); });
      $("month").addEventListener("change", select);
      $("year").addEventListener("change", select);
      $("btn-fill").addEventListener("click", function () { sheet.fill(current); typed = true; render(); });
      $("btn-generate").addEventListener("click", generate);
      $("btn-folder").addEventListener("click", chooseFolder);
      select();
      // the hours live only on this page: ask before leaving, and do not let a dropped file replace it
      win.addEventListener("beforeunload", function (event) {
        if (!typed) return;
        event.preventDefault();
        event.returnValue = "";
      });
      ["dragover", "drop"].forEach(function (type) {
        doc.addEventListener(type, function (event) {
          var types = event.dataTransfer && event.dataTransfer.types;
          if (!types || Array.from(types).indexOf("Files") >= 0) event.preventDefault();
        });
      });
      if (typeof win.showDirectoryPicker === "function") {
        dir = await store.loadFolder("manager");
        folderLabel();
        $("btn-folder").hidden = false;
      }
    }

    return { start: start, chooseFolder: chooseFolder, generate: generate };
  }

  return { create: create };
});
