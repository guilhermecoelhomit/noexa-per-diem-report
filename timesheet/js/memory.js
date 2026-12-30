// What this browser keeps: fields in localStorage, chosen folders in IndexedDB. Nothing here ever fails:
// where the browser will not store, it is typed or chosen again on the next visit.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else (root.Timesheet = root.Timesheet || {}).memory = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var PREFIX = "noexa-timesheet.", DB = "noexa-timesheet", STORE = "folders"; // the origin is shared

  function create(win) {
    function local(action) {
      try { return action(win.localStorage); } catch (e) { return null; }
    }
    function connect() {
      return new Promise(function (resolve, reject) {
        var request = win.indexedDB.open(DB, 1);
        request.onupgradeneeded = function () { request.result.createObjectStore(STORE); };
        request.onsuccess = function () { resolve(request.result); };
        request.onerror = function () { reject(request.error); };
      });
    }
    async function use(mode, action) {
      try {
        var db = await connect();
        try {
          return await new Promise(function (resolve, reject) {
            var tx = db.transaction(STORE, mode), request = action(tx.objectStore(STORE));
            tx.oncomplete = function () { resolve(request.result); };
            tx.onerror = tx.onabort = function () { reject(tx.error); };
          });
        } finally {
          db.close();
        }
      } catch (e) {
        return null;
      }
    }
    return {
      get: function (key) { return local(function (s) { return s.getItem(PREFIX + key); }); },
      set: function (key, value) { local(function (s) { s.setItem(PREFIX + key, value); }); },
      remove: function (key) { local(function (s) { s.removeItem(PREFIX + key); }); },
      loadFolder: async function (name) { return (await use("readonly", function (s) { return s.get(name); })) || null; },
      saveFolder: function (name, handle) { return use("readwrite", function (s) { return s.put(handle, name); }); }
    };
  }

  return { create: create };
});
