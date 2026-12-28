// The Finance folder chosen last time, kept by this browser for the next visit (spec 3.0). Only the handle
// is kept: no file, name or amount. It is the one thing the web edition stores.
//   memory.create(window) -> {load(): Promise<handle|null>, save(handle), forget(): Promise}
//       none of them fails: where the browser will not store, the folder is chosen on each visit
(function (root) {
  "use strict";
  var space = (root.PlafondControl = root.PlafondControl || {});
  var DB = "noexa-plafond-control", STORE = "folder", KEY = "finance";

  function create(win) {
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
      load: async function () { return (await use("readonly", function (s) { return s.get(KEY); })) || null; },
      save: function (handle) { return use("readwrite", function (s) { return s.put(handle, KEY); }); },
      forget: function () { return use("readwrite", function (s) { return s.delete(KEY); }); }
    };
  }

  space.memory = { create: create };
})(typeof self !== "undefined" ? self : this);
