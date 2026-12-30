// The alert: how many timesheets wait in the approvals folder of this browser, shown on the way to Approvals.
// It only reads a folder that was already allowed; it never asks, and does nothing for who never chose one.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else {
    var T = root.Timesheet = root.Timesheet || {};
    T.badge = factory();
    T.badge.watch(root, document.currentScript.src.replace(/badge\.js.*$/, ""));
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var EVERY = 60000;

  function show(doc, targets, count) {
    targets.forEach(function (target) {
      var mark = target.querySelector(".pending-badge");
      if (!count) { if (mark) mark.remove(); return; }
      if (!mark) {
        mark = doc.createElement("span");
        mark.className = "pending-badge";
        mark.style.cssText = "display:inline-flex;align-items:center;justify-content:center;vertical-align:middle;" +
          "box-sizing:border-box;height:20px;min-width:20px;margin:0 0 0 8px;position:relative;top:-2px;padding:0 5px;border-radius:999px;" +
          "background:#c62828;color:#fff;font-size:12px;line-height:1;font-weight:700;font-variant-numeric:tabular-nums";
        target.appendChild(mark);
      }
      mark.textContent = count;
      mark.title = count + (count === 1 ? " timesheet" : " timesheets") + " to approve";
    });
    var title = doc.title.replace(/^\(\d+\) /, "");
    doc.title = count ? "(" + count + ") " + title : title;
  }

  function script(doc, src) {
    return new Promise(function (resolve, reject) {
      var node = doc.createElement("script");
      node.src = src;
      node.async = false;
      node.onload = resolve;
      node.onerror = reject;
      doc.body.appendChild(node);
    });
  }

  // loads only what the page does not already have
  async function watch(win, base) {
    var doc = win.document, T = win.Timesheet, busy = false;
    async function need(present, name) { if (!present()) await script(doc, base + name); }
    async function check() {
      var targets = Array.from(doc.querySelectorAll("#open-timesheet, #open-approvals"));
      if (busy || !targets.length) return;
      busy = true;
      try {
        await need(function () { return T.memory; }, "memory.js");
        var dir = await T.memory.create(win).loadFolder("approvals");
        if (!dir || (dir.queryPermission && (await dir.queryPermission({ mode: "readwrite" })) !== "granted")) return;
        await need(function () { return win.PDFLib; }, "../../vendor/pdf-lib.min.js");
        await need(function () { return win.PerDiemEngine && win.PerDiemEngine.download; }, "../../engine/download.js");
        await need(function () { return T.calendar; }, "calendar.js");
        await need(function () { return T.sheet; }, "sheet.js");
        await need(function () { return T.folder; }, "folder.js");
        await need(function () { return T.pdf; }, "pdf.js");
        await need(function () { return T.approvals; }, "approvals.js");
        show(doc, targets, (await T.approvals.pending(win.PDFLib, dir)).length);
      } catch (e) {
        /* the alert is a help: the page works without it */
      } finally {
        busy = false;
      }
    }
    win.addEventListener("focus", check);
    win.setInterval(check, EVERY);
    await check();
  }

  return { show: show, watch: watch };
});
