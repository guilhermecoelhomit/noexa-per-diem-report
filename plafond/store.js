// Plafond Control data file (spec §3.3): PlafondControl.json in the root of the chosen folder.
//   store.load(rootHandle) -> Promise<{state: "ok"|"absent"|"corrupt", data, stamp, conflicts: [name]}>
//       data: {version: 1, people: [Person]} (see calc.js); no people when absent, null when corrupt
//       stamp: the text that was read, null when there was no file
//       conflicts: other PlafondControl*.json files in the root (e.g. OneDrive conflict copies), never read
//       rejects when the file exists but cannot be read: that is not "absent"
//   store.save(rootHandle, data, stamp) -> Promise<{ok: true, stamp} | {ok: false, reason}>
//       "invalid": the data to write is not valid; "corrupt": the file on disk is not valid; "changed":
//       the file is no longer the one that was read; "error": reading or writing failed. Nothing is
//       written in any of them. Saves run one at a time, each with the data as it was when called.
// Valid means JSON of this version whose values cannot give wrong money (see valid()).
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../engine/filenames.js"), require("./calc.js"));
  } else {
    var app = (root.PlafondControl = root.PlafondControl || {});
    app.store = factory(root.PerDiemEngine.filenames, app.calc);
  }
})(typeof self !== "undefined" ? self : this, function (filenames, calc) {
  "use strict";
  var NAME = "PlafondControl.json";
  var COPY = /^PlafondControl.*\.json$/i;
  var YEAR = /^\d{4}$/;
  var YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
  var CATEGORIES = calc.CATEGORIES.map(function (c) { return c.key; });

  function isObject(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }

  // Absent means zero, so only what is there is checked.
  function optional(value, test) { return value === undefined || test(value); }

  // An object whose keys and values all pass.
  function every(object, key, test) {
    return isObject(object) && Object.keys(object).every(function (k) { return key(k) && test(object[k]); });
  }

  function isCategory(key) { return CATEGORIES.indexOf(key) >= 0; }

  function isYear(key) { return YEAR.test(key); }

  function isMonth(value) { return typeof value === "string" && YEAR_MONTH.test(value); }

  // A test that passes each non-empty string once.
  function onceEach() {
    var seen = new Set();
    return function (value) {
      if (typeof value !== "string" || !value || seen.has(value)) return false;
      seen.add(value);
      return true;
    };
  }

  function validPlafond(values) {
    return Array.isArray(values) && values.length === 12 && values.every(Number.isSafeInteger);
  }

  function validEntry(entry, newId) {
    return isObject(entry) && newId(entry.id) && Number.isInteger(entry.month) && entry.month >= 1 &&
      entry.month <= 12 && isCategory(entry.category) && Number.isSafeInteger(entry.cents);
  }

  function validYear(year, newId) {
    return isObject(year) &&
      optional(year.opening, function (o) { return every(o, isCategory, Number.isSafeInteger); }) &&
      optional(year.plafond, function (p) { return every(p, isCategory, validPlafond); }) &&
      optional(year.manual, function (m) {
        return Array.isArray(m) && m.every(function (entry) { return validEntry(entry, newId); });
      });
  }

  function valid(data) {
    if (!isObject(data) || data.version !== 1 || !Array.isArray(data.people)) return false;
    // two people with the same id or file name would be given each other's reports
    var newPersonId = onceEach(), newStem = onceEach(), newEntryId = onceEach();
    return data.people.every(function (person) {
      if (!isObject(person) || !newPersonId(person.id) || typeof person.name !== "string") return false;
      var stem = filenames.stem(person.name);
      return !!stem && newStem(stem.toLowerCase()) && isMonth(person.since) &&
        optional(person.noExpenses, function (months) { return Array.isArray(months) && months.every(isMonth); }) &&
        optional(person.years, function (years) {
          return every(years, isYear, function (year) { return validYear(year, newEntryId); });
        });
    });
  }

  // The data of a file's text, or null when it is not valid.
  function parse(text) {
    var data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      return null;
    }
    return valid(data) ? data : null;
  }

  // The file's text, or null when there is no file. Any other failure rejects.
  async function read(rootHandle) {
    var handle;
    try {
      handle = await rootHandle.getFileHandle(NAME);
    } catch (e) {
      if (e.name === "NotFoundError") return null;
      throw e;
    }
    return (await handle.getFile()).text();
  }

  async function copies(rootHandle) {
    var names = [];
    for await (var entry of rootHandle.values()) {
      if (entry.kind === "file" && COPY.test(entry.name) && entry.name.toLowerCase() !== NAME.toLowerCase()) {
        names.push(entry.name);
      }
    }
    return names.sort();
  }

  async function load(rootHandle) {
    var stamp = await read(rootHandle);
    var data = stamp === null ? { version: 1, people: [] } : parse(stamp);
    var state = stamp === null ? "absent" : data ? "ok" : "corrupt";
    return { state: state, data: data, stamp: stamp, conflicts: await copies(rootHandle) };
  }

  async function abort(writable) {
    try { await writable.abort(); } catch (ignored) { /* already closed or errored */ }
  }

  // false when the file changed while the text was being written: it is then left as it is.
  async function write(rootHandle, text, stamp) {
    var created = stamp === null;
    var writable = await (await rootHandle.getFileHandle(NAME, { create: created })).createWritable();
    try {
      await writable.write(text);
      // a file that was just created is empty
      if (await read(rootHandle) !== (created ? "" : stamp)) {
        await abort(writable);
        return false;
      }
      await writable.close(); // the file is only replaced here
    } catch (e) {
      await abort(writable);
      throw e;
    }
    return true;
  }

  // Creating the handle makes an empty file, which would read as corrupt for good.
  async function removeEmpty(rootHandle) {
    try {
      if (await read(rootHandle) === "") await rootHandle.removeEntry(NAME);
    } catch (ignored) { /* the write error is what gets reported */ }
  }

  async function replace(rootHandle, text, stamp) {
    var current;
    try {
      current = await read(rootHandle);
      if (current !== null && !parse(current)) return { ok: false, reason: "corrupt" };
      if (current !== stamp) return { ok: false, reason: "changed" };
      if (!await write(rootHandle, text, stamp)) return { ok: false, reason: "changed" };
    } catch (e) {
      if (current === null) await removeEmpty(rootHandle);
      return { ok: false, reason: "error" };
    }
    return { ok: true, stamp: text };
  }

  var queue = Promise.resolve();

  function save(rootHandle, data, stamp) {
    var text;
    try {
      // taken now, and checked as it will be written: JSON turns NaN and holes into null
      text = JSON.stringify(data, null, 2);
    } catch (e) {
      text = undefined;
    }
    if (!parse(text)) return Promise.resolve({ ok: false, reason: "invalid" });
    var result = queue.then(function () { return replace(rootHandle, text, stamp); });
    queue = result; // replace() never rejects
    return result;
  }

  return { load: load, save: save };
});
