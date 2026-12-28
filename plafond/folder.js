// Index of the synced folder (spec §3.1-3.2): the report PDFs in the "Per Diem Reports…" and
// "Expense Reports…" folders, and which one counts for each person, kind and month.
//   folder.parseName(filename) -> {stem, kind, year, month (1-12)} | null
//   folder.scan(rootHandle, readBytes, onProgress) -> Promise<{files, missing: ["perdiem"|"expenses"], stray}>
//       stray: [name] of report PDFs lying in the root itself; they are never read or counted
//       onProgress(n, total) (optional) is called before the n-th PDF is read
//       readBytes(bytes) -> Promise<Report> (see reader.js)
//       files: [{name, path, modified, report}]; report is null when the name is not a report name,
//       modified is null when the file could not even be opened
//   folder.index(files, people) -> {get(personId, kind, year, month), unassigned, unknown}
//       get -> {report, file, others: [name], warnings: [string]} | null
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../engine/filenames.js"));
  } else {
    (root.PlafondControl = root.PlafondControl || {}).folder = factory(root.PerDiemEngine.filenames);
  }
})(typeof self !== "undefined" ? self : this, function (filenames) {
  "use strict";
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var NAME = new RegExp("^([A-Za-z0-9]+)_(PerDiem|Expenses)_(" + MONTHS.join("|") + ")(\\d\\d)" +
    "(_\\d{4}-\\d\\d-\\d\\d)?(_\\d{4}(\\d\\d)?)?(_\\d+)?( \\(\\d+\\))?\\.pdf$");
  var FOLDERS = { perdiem: "Per Diem Reports", expenses: "Expense Reports" };
  var TITLES = { perdiem: "Per Diem", expenses: "Expenses" };

  function parseName(filename) {
    var m = NAME.exec(filename);
    if (!m) return null;
    return { stem: m[1], kind: m[2] === "PerDiem" ? "perdiem" : "expenses",
      year: 2000 + Number(m[4]), month: MONTHS.indexOf(m[3]) + 1 };
  }

  async function load(handle, path, readBytes) {
    var out = { name: handle.name, path: path, modified: null, report: null };
    var wanted = parseName(handle.name) !== null;
    try {
      var file = await handle.getFile();
      out.modified = file.lastModified;
      if (wanted) out.report = await readBytes(new Uint8Array(await file.arrayBuffer()));
    } catch (e) {
      // e.g. a file that is only in the cloud, or locked: the rest of the folder is still read
      if (wanted) out.report = { ok: false, reason: "unreadable" };
    }
    return out;
  }

  // A folder that cannot be listed rejects the scan: a partial list would show reports as missing.
  async function walk(dir, path, found) {
    for await (var entry of dir.values()) {
      var at = path + "/" + entry.name;
      if (entry.kind === "directory") await walk(entry, at, found);
      else if (/\.pdf$/i.test(entry.name)) found.push({ handle: entry, path: at });
    }
  }

  async function scan(rootHandle, readBytes, onProgress) {
    var pdfs = [], files = [], found = {}, stray = [];
    for await (var entry of rootHandle.values()) {
      if (entry.kind !== "directory") {
        if (parseName(entry.name)) stray.push(entry.name);
        continue;
      }
      for (var kind in FOLDERS) {
        if (entry.name.toLowerCase().indexOf(FOLDERS[kind].toLowerCase()) !== 0) continue;
        found[kind] = true;
        await walk(entry, entry.name, pdfs);
      }
    }
    // everything is listed first, so that the total is known
    for (var i = 0; i < pdfs.length; i++) {
      if (onProgress) onProgress(i + 1, pdfs.length);
      files.push(await load(pdfs[i].handle, pdfs[i].path, readBytes));
    }
    return { files: files, missing: Object.keys(FOLDERS).filter(function (k) { return !found[k]; }),
      stray: stray.sort() };
  }

  function monthText(year, month) { return MONTHS[month - 1] + " " + year; }

  // What one file says about itself: the slots it fills and the report each one shows.
  // The month is the title's, or the name's when no title was read. When the name and the title give
  // different kinds, the file fills both kinds' slots as inconsistent, so that neither of them
  // silently shows an older report.
  function entriesOf(file, named) {
    var report = file.report, warnings = [];
    var titled = !!report.year && !!report.month;
    var year = titled ? report.year : named.year, month = titled ? report.month : named.month;
    if (year !== named.year || month !== named.month) {
      warnings.push("The file name says " + monthText(named.year, named.month) +
        " but the report says " + monthText(year, month) + ".");
    }
    var kinds = [named.kind], mismatch = !!report.kind && report.kind !== named.kind;
    if (mismatch) {
      warnings.push("The file name says " + TITLES[named.kind] + " but the report says " + TITLES[report.kind] + ".");
      kinds.push(report.kind);
    }
    return kinds.map(function (kind) {
      return { key: slot(named.stem, kind, year, month), file: file, warnings: warnings,
        report: mismatch ? { ok: false, reason: "inconsistent", kind: kind, year: year, month: month } : report };
    });
  }

  function slot(stem, kind, year, month) { return [stem.toLowerCase(), kind, year, month].join("|"); }

  // Newest first; same date, the greater name. A file whose date could not be read counts as the
  // newest, so that an older version is never used in its place.
  function newestFirst(a, b) {
    var x = a.file.modified === null ? Infinity : a.file.modified;
    var y = b.file.modified === null ? Infinity : b.file.modified;
    if (x !== y) return x > y ? -1 : 1;
    if (a.file.name !== b.file.name) return a.file.name > b.file.name ? -1 : 1;
    return 0;
  }

  function index(files, people) {
    var stems = new Map(), known = new Set(), slots = new Map(), unassigned = [], unknown = [];
    people.forEach(function (p) {
      var stem = filenames.stem(p.name);
      if (!stem) return;
      stems.set(p.id, stem);
      known.add(stem.toLowerCase());
    });
    files.forEach(function (file) {
      var named = parseName(file.name);
      if (!named || file.report.reason === "not_a_report") unknown.push(file);
      if (!named) return;
      if (!known.has(named.stem.toLowerCase())) unassigned.push(file);
      entriesOf(file, named).forEach(function (entry) {
        if (!slots.has(entry.key)) slots.set(entry.key, []);
        slots.get(entry.key).push(entry);
      });
    });
    slots.forEach(function (versions) { versions.sort(newestFirst); });

    function get(personId, kind, year, month) {
      var stem = stems.get(personId);
      var versions = stem && slots.get(slot(stem, kind, year, month));
      if (!versions) return null;
      var newest = versions[0], warnings = newest.warnings.slice();
      if (newest.file.modified === null) warnings.push("This file could not be opened.");
      return { report: newest.report, file: newest.file,
        others: versions.slice(1).map(function (v) { return v.file.name; }), warnings: warnings };
    }

    return { get: get, unassigned: unassigned, unknown: unknown };
  }

  return { parseName: parseName, scan: scan, index: index };
});
