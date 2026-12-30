// The password asked before the approvals screen opens (the same one as Plafond Control).
//   lock.open({document, window, hash?}) -> Promise, resolved when the right password is entered
// Only a PBKDF2 hash of it is here. This keeps out who merely finds the page, not who reads or edits its
// code: what protects the data is who has access to the folders.
(function (root) {
  "use strict";
  var SALT = "noexa-plafond-control", ITERATIONS = 200000;
  var HASH = "8db0dced667c1e6478b8b9037c2c1c2b932a063ca254c75398fc03ed4c510015";

  async function hashOf(win, word) {
    var subtle = win.crypto.subtle, bytes = new win.TextEncoder();
    var key = await subtle.importKey("raw", bytes.encode(word), "PBKDF2", false, ["deriveBits"]);
    var bits = await subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: bytes.encode(SALT), iterations: ITERATIONS }, key, 256);
    return Array.from(new Uint8Array(bits), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }

  function open(o) {
    var doc = o.document, win = o.window, expected = o.hash || HASH;
    var hidden = ["status", "view"].map(function (id) { return doc.getElementById(id); });
    function make(tag, parent, props) {
      var node = doc.createElement(tag);
      Object.keys(props || {}).forEach(function (name) { node[name] = props[name]; });
      parent.appendChild(node);
      return node;
    }
    var form = doc.createElement("form");
    form.id = "lock-form";
    form.className = "card";
    var field = make("input", make("label", form, { textContent: "Password" }),
      { id: "lock-password", className: "fld", type: "password", autocomplete: "off" });
    var enter = make("button", form, { type: "submit", className: "primary", textContent: "Enter" });
    var error = make("p", form, { id: "lock-error", className: "note warning" });
    error.setAttribute("role", "alert");
    hidden.forEach(function (node) { node.hidden = true; });
    doc.querySelector("main").appendChild(form);
    field.focus();

    return new Promise(function (resolve) {
      form.addEventListener("submit", async function (event) {
        event.preventDefault();
        if (field.disabled) return;
        field.disabled = enter.disabled = true;
        error.textContent = "";
        var found;
        try {
          found = await hashOf(win, field.value);
        } catch (e) {
          error.textContent = "The password could not be checked in this browser.";
        }
        if (found === expected) {
          form.remove();
          hidden.forEach(function (node) { node.hidden = false; });
          resolve();
          return;
        }
        if (found !== undefined) error.textContent = "Wrong password.";
        field.value = "";
        field.disabled = enter.disabled = false;
        field.focus();
      });
    });
  }

  var space = (root.Timesheet = root.Timesheet || {});
  space.lock = { open: open, SALT: SALT, ITERATIONS: ITERATIONS, HASH: HASH };
  if (typeof module === "object" && module.exports) module.exports = space.lock;
})(typeof self !== "undefined" ? self : this);
