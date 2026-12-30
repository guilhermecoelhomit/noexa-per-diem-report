// Files: permission on a chosen folder, writing without ever replacing, and plain downloads.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("../../engine/download.js"));
  else (root.Timesheet = root.Timesheet || {}).folder = factory(root.PerDiemEngine.download);
})(typeof self !== "undefined" ? self : this, function (download) {
  "use strict";

  async function allowed(handle, mode) {
    var what = { mode: mode };
    try {
      if (!handle.queryPermission || (await handle.queryPermission(what)) === "granted") return true;
      return (await handle.requestPermission(what)) === "granted";
    } catch (e) {
      return false;
    }
  }

  async function exists(dir, name) {
    try { await dir.getFileHandle(name); return true; }
    catch (e) { if (e && e.name === "NotFoundError") return false; throw e; }
  }

  async function writeNew(dir, fileName, bytes) {
    var stem = fileName.replace(/\.pdf$/i, ""), name = fileName;
    for (var n = 2; await exists(dir, name); n++) name = stem + " (" + n + ").pdf";
    var handle = await dir.getFileHandle(name, { create: true });
    var out;
    try {
      out = await handle.createWritable();
      await out.write(bytes);
      await out.close();
    } catch (e) {
      // an empty or half file must not stay: it would pass for a saved one
      try { if (out && out.abort) await out.abort(); } catch (x) { /* already closed */ }
      try { await dir.removeEntry(name); } catch (x) { /* nothing was left */ }
      throw e;
    }
    return name;
  }

  // Straight to the Downloads folder, with no "Save as" dialog.
  function save(win, bytes, fileName) {
    var text = "";
    for (var i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return download.savePdf(win.btoa(text), fileName, {
      window: { atob: win.atob.bind(win) }, document: win.document, URL: win.URL, Blob: win.Blob,
      setTimeout: win.setTimeout.bind(win)
    });
  }

  return { allowed: allowed, writeNew: writeNew, save: save };
});
