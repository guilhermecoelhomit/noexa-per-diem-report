// Plafond Control page: folder picking, app state and screens (spec §2, §3.3, §5.1).
//   app.create(env) -> {start(), open(), reload(), state, mutate(fn), show(view, params), view,
//                       message(text), newId(), today, currentMonth()}
//       env: {document, window, today: "YYYY-MM-DD" or a Date, pdfjs: the pdf.js module}
//   showing(params) -> whether the screen on show was drawn with this params object
//   saveStarted() -> a function to call when that save ends; state.saving counts the ones running
//   saved() -> Promise: no save is running and what came of each has been dealt with
//   released() -> Promise: no button is being pressed. Nothing is drawn again before that, or the click
//       would be lost with the button it started on
//   redrawing: true while the old screen is removed (a field losing focus then was not left by the user)
//   A screen drawn again with the same params gives the focus, caret and any text not yet saved back to
//       the input that has a data-key; an input holding such text has the attribute data-dirty.
//   state: {root, data, stamp, index, missing, stray, warnings, conflicts, saving, failures}; data and index are
//       null until the folder and the data file were both read; failures counts the changes not saved
//   mutate(fn) -> Promise<bool>: fn changes a copy of the data, which is saved and read again
//   Screens register in PlafondControl.views: name -> {label (omit to leave it out of the menu),
//       render(container, app, params), unsaved(app, params) (optional: something typed is not in the
//       file, so leaving the page asks first)}. The current one is drawn again after every load.
(function (root) {
  "use strict";
  var space = (root.PlafondControl = root.PlafondControl || {});
  var DEFAULT_VIEW = "overview";
  var UNSUPPORTED = "This app needs Microsoft Edge or Google Chrome.";
  var CREATE = "Create PlafondControl.json in this folder?";
  var DAMAGED = "PlafondControl.json in this folder is damaged, so nothing can be shown or changed. " +
    "Restore an earlier version of it or correct it, then press Reload. " +
    "An empty PlafondControl.json can safely be deleted.";
  var NOT_CREATED = "No file was created. Press Reload or choose another folder.";
  var UNREAD = "Could not read PlafondControl.json. Check that it is not open or locked, then press Reload.";
  var NO_FOLDER = "Could not read the folder. Check that OneDrive has finished syncing, then press Reload.";
  var GONE = "PlafondControl.json is no longer in this folder. Your change was not saved; press Reload.";
  var NOT_SAVED = {
    changed: "The file was changed by someone else. Your change was not saved; please do it again.",
    corrupt: "Your change was not saved. " + DAMAGED,
    invalid: "Your change was not saved: it is not valid for PlafondControl.json.",
    error: "Could not save PlafondControl.json. Your change was not saved; check that the file is not open " +
      "or locked, then try again."
  };
  // after a save that went through
  var SAVED_BUT = {
    unread: "Your change was saved, but the file could not be read again. Press Reload.",
    corrupt: "Your change was saved, but the file is not valid now. " + DAMAGED,
    absent: "Your change was saved, but PlafondControl.json is no longer in this folder. Press Reload."
  };
  var FOLDER_GONE = "The folder used last time is no longer there. Choose the Finance folder again.";
  var NOT_ALLOWED = "The browser was not allowed to use that folder. Press the button again, or choose a folder.";
  var FOLDER_NAMES = { perdiem: ["Per Diem Reports", "Per Diem"], expenses: ["Expense Reports", "Expenses"] };

  function create(env) {
    var doc = env.document, win = env.window;
    var reader = space.reader, folder = space.folder, store = space.store;
    var state = { saving: 0, failures: 0 };
    var held = null, idle = []; // the press of a button under way; who waits for the saves to end
    var files = [], params = {}, drawn = null, queue = Promise.resolve(), running = 0, picking = false;
    var app = { state: state, view: DEFAULT_VIEW, today: env.today };
    var memory = space.memory.create(win);
    var last = null; // the folder of an earlier visit, while the browser still has to allow it
    // without it pdf.js cannot start, and every report would read as "unreadable"
    env.pdfjs.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.mjs";

    function $(id) { return doc.getElementById(id); }

    function reset(rootHandle) {
      Object.assign(state, { root: rootHandle, data: null, stamp: null, index: null, missing: [], stray: [],
        warnings: [],        conflicts: [] });
      files = [];
    }

    function ready() { return !!(state.data && state.index); }

    function press(event) {
      if (held || event.button || !event.target.closest || !event.target.closest("button")) return;
      var done, promise = new Promise(function (resolve) { done = resolve; });
      held = { promise: promise, done: done };
    }

    function release() {
      var current = held;
      if (!current) return;
      // one tick, so that the click of this press has been handled
      win.setTimeout(function () {
        if (held === current) held = null;
        current.done();
      }, 0);
    }

    doc.addEventListener("mousedown", press, true);
    doc.addEventListener("mouseup", release, true);
    // a press that will get no mouseup
    doc.addEventListener("dragstart", release, true);
    doc.addEventListener("contextmenu", release, true);
    win.addEventListener("blur", release);

    function released() { return held ? held.promise : Promise.resolve(); }

    function saveStarted() {
      state.saving++;
      return function () {
        if (!--state.saving) idle.splice(0).forEach(function (go) { go(); });
      };
    }

    async function saved() {
      while (state.saving) {
        await new Promise(function (go) { idle.push(go); });
        // one tick, so that whoever saved has emptied what it saved
        await new Promise(function (go) { win.setTimeout(go, 0); });
      }
    }

    function leaving(event) {
      var view = space.views[app.view];
      if (!state.saving && !(drawn === params && view.unsaved && view.unsaved(app, params))) return;
      event.preventDefault();
      event.returnValue = "";
    }

    function message(text) {
      $("message").textContent = text;
      $("message").hidden = !text;
    }

    function status(text) { $("status").textContent = text; }

    function banner(id, lines) {
      $(id).textContent = lines.join("\n");
      $(id).hidden = !lines.length;
    }

    function menu() {
      var nav = $("nav"), views = space.views;
      nav.textContent = "";
      var names = Object.keys(views).filter(function (name) { return views[name].label; });
      if (!ready() || names.length < 2) return;
      names.forEach(function (name) {
        var button = doc.createElement("button");
        button.type = "button";
        button.textContent = views[name].label;
        if (name === app.view) button.setAttribute("aria-current", "page");
        button.addEventListener("click", function () {
          message("");
          show(name);
        });
        nav.appendChild(button);
      });
    }

    // What the user is doing in a field, taken before the screen is removed.
    function focused(box) {
      var e = doc.activeElement;
      if (drawn !== params || !e || e.tagName !== "INPUT" || !box.contains(e) || !e.getAttribute("data-key")) {
        return null;
      }
      return { key: e.getAttribute("data-key"), value: e.value, dirty: e.hasAttribute("data-dirty"),
        invalid: e.classList.contains("invalid"), start: e.selectionStart, end: e.selectionEnd };
    }

    function giveBack(box, kept) {
      var e = kept && box.querySelector("[data-key='" + kept.key + "']");
      if (!e || e.disabled) return;
      if (kept.dirty) {
        e.value = kept.value;
        e.setAttribute("data-dirty", "");
        e.classList.toggle("invalid", kept.invalid);
      }
      e.focus();
      // a caret kept over another text, or a partial selection of it, would mix the two
      var whole = kept.start === 0 && kept.end === kept.value.length;
      if (e.value !== kept.value || whole) e.select();
      else if (kept.start !== null) e.setSelectionRange(kept.start, kept.end);
    }

    function render() {
      banner("conflicts", state.conflicts.length ? ["Conflict copies found: " + state.conflicts.join(", ") +
        ". Only PlafondControl.json is used; compare them and delete the ones you do not need."] : []);
      state.warnings = state.missing.map(function (kind) {
        return "No folder starting with \u201c" + FOLDER_NAMES[kind][0] + "\u201d was found, so missing " +
          FOLDER_NAMES[kind][1] + " reports are not flagged.";
      });
      banner("warnings", state.warnings);
      $("btn-reload").hidden = !state.root;
      buttons();
      menu();
      var box = $("view"), kept = focused(box);
      app.redrawing = true;
      box.textContent = "";
      app.redrawing = false;
      drawn = null;
      if (!ready()) return;
      drawn = params;
      space.views[app.view].render(box, app, params);
      giveBack(box, kept);
    }

    function show(view, viewParams) {
      if (!space.views[view]) throw new Error("Unknown view: " + view);
      app.view = view;
      params = viewParams || {};
      render();
    }

    function buttons() {
      $("btn-choose").disabled = running > 0 || picking;
      $("btn-reload").disabled = running > 0;
      $("btn-reopen").hidden = !last || !!state.root;
      $("btn-reopen").disabled = running > 0 || picking;
      $("btn-reopen").textContent = last ? "Open " + last.name : "";
      // one button stands out: opening the folder of last time, when that is on offer
      $("btn-choose").classList.toggle("primary", $("btn-reopen").hidden);
    }

    // One load or save at a time: each starts from what the one before left.
    function enqueue(task) {
      var result = queue.then(async function () {
        running++;
        buttons();
        try {
          return await task();
        } finally {
          running--;
          buttons();
        }
      });
      queue = result.catch(function () {}); // the caller gets the failure
      return result;
    }

    // What store.load found, or null (with a message) when the file could not be read.
    async function readData() {
      try {
        var loaded = await store.load(state.root);
        state.conflicts = loaded.conflicts;
        return loaded;
      } catch (e) {
        message(UNREAD);
        return null;
      }
    }

    function use(loaded) {
      var usable = !!loaded && loaded.state === "ok";
      state.data = usable ? loaded.data : null;
      state.stamp = usable ? loaded.stamp : null;
      state.index = usable && state.index ? folder.index(files, state.data.people) : null;
    }

    // The data file again, after a save or a refused one. The reports are not read again.
    async function refresh() {
      var loaded = await readData();
      await released();
      use(loaded);
      render();
      return loaded;
    }

    async function loadFolder(rootHandle) {
      reset(rootHandle);
      message("");
      render();
      var loaded = await readData();
      if (loaded && loaded.state === "absent") {
        // a new file would not have what is in the copies, so they are named before asking
        var copies = loaded.conflicts.length ? "\n\nConflict copies were found: " + loaded.conflicts.join(", ") +
          ". A new file would not include what is in them." : "";
        if (!win.confirm(CREATE + copies)) {
          message(NOT_CREATED);
          return render();
        }
        var created = await store.save(rootHandle, loaded.data, null);
        if (!created.ok) message(NOT_SAVED[created.reason]);
        loaded = created.ok ? await readData() : null;
      }
      if (loaded && loaded.state === "corrupt") message(DAMAGED);
      if (!loaded || loaded.state !== "ok") return render();
      var scanned;
      try {
        status("Reading the folder…");
        scanned = await folder.scan(rootHandle, function (bytes) { return reader.read(env.pdfjs, bytes); },
          function (n, total) { status("Reading " + n + " of " + total + "…"); });
      } catch (e) {
        message(NO_FOLDER);
        return render();
      } finally {
        status("");
      }
      files = scanned.files;
      state.missing = scanned.missing;
      state.stray = scanned.stray;
      state.data = loaded.data;
      state.stamp = loaded.stamp;
      state.index = folder.index(files, state.data.people);
      render();
      // only a folder that could be used is kept for the next visit
      await memory.save(rootHandle);
    }

    async function open() {
      message("");
      var picked;
      picking = true;
      buttons();
      try {
        picked = await win.showDirectoryPicker({ mode: "readwrite" });
      } catch (e) {
        if (e.name !== "AbortError") message("Could not open the folder. Please try again.");
        return;
      } finally {
        picking = false;
        buttons();
      }
      await enqueue(function () {
        // what was typed and not saved belongs to the folder left behind
        params = params.id ? { id: params.id, year: params.year, month: params.month } : {};
        return loadFolder(picked);
      });
    }

    // The folder of an earlier visit: opened at once when the browser still allows it, else one press away.
    async function remembered() {
      var handle = await memory.load(), permission;
      if (!handle || state.root || picking) return;
      try {
        permission = await handle.queryPermission({ mode: "readwrite" });
      } catch (e) {
        return;
      }
      if (state.root || picking) return;
      if (permission === "granted") return enqueue(function () { return openRemembered(handle); });
      last = handle;
      buttons();
    }

    async function openRemembered(handle) {
      try {
        await handle.values()[Symbol.asyncIterator]().next();
      } catch (e) {
        if (e.name !== "NotFoundError") return message(NO_FOLDER);
        last = null;
        buttons();
        await memory.forget();
        return message(FOLDER_GONE);
      }
      return loadFolder(handle);
    }

    async function reopen() {
      var handle = last, permission;
      message("");
      try {
        // before anything else is awaited: the browser asks only while the press is fresh
        permission = await handle.requestPermission({ mode: "readwrite" });
      } catch (e) {
        permission = "denied";
      }
      if (permission !== "granted") return message(NOT_ALLOWED);
      await enqueue(function () { return openRemembered(handle); });
    }

    function reload() {
      return enqueue(function () { return loadFolder(state.root); });
    }

    function mutate(change) {
      var rootHandle = state.root, ended = saveStarted(), ok = false;
      message("");
      return enqueue(async function () {
        if (state.root !== rootHandle || !ready()) return false;
        var copy = JSON.parse(JSON.stringify(state.data));
        change(copy);
        var result = await store.save(rootHandle, copy, state.stamp);
        if (result.ok) {
          var saved = await refresh();
          var after = saved ? saved.state : "unread";
          if (after !== "ok") message(SAVED_BUT[after]);
          return true;
        }
        var reread = result.reason === "changed" || result.reason === "corrupt";
        var loaded = reread ? await refresh() : null;
        var text = loaded && loaded.state === "absent" ? GONE : NOT_SAVED[result.reason];
        await released(); // a message now would move the button being pressed away
        message(reread && !loaded ? text + "\n" + UNREAD : text);
        return false;
      }).then(function (result) {
        ok = result;
        return result;
      }).finally(function () {
        if (!ok) state.failures++;
        ended();
      });
    }

    function start() {
      status("");
      if (typeof win.showDirectoryPicker !== "function") return message(UNSUPPORTED);
      $("btn-choose").hidden = false;
      $("btn-choose").addEventListener("click", open);
      $("btn-reload").addEventListener("click", reload);
      $("btn-reopen").addEventListener("click", reopen);
      win.addEventListener("beforeunload", leaving);
      remembered();
    }

    reset(null);
    return Object.assign(app, {
      start: start, open: open, reload: reload, mutate: mutate, show: show, message: message,
      saveStarted: saveStarted, saved: saved, released: released,
      showing: function (one) { return drawn === one; },
      newId: function () { return win.crypto.randomUUID(); },
      currentMonth: function () {
        var day = env.today;
        if (typeof day === "string") return day.slice(0, 7);
        return day.getFullYear() + "-" + ("0" + (day.getMonth() + 1)).slice(-2);
      }
    });
  }

  space.app = { create: create };
})(typeof self !== "undefined" ? self : this);
