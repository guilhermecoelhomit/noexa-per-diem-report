// People screen (spec §5.4): the list, and one form that adds a person or edits the chosen one.
// Registers itself in PlafondControl.views.people; params: {edit: personId} to edit. The screen adds
// draft {name, email, since} and, when adding, {a_<category>, from} (the optional yearly plafond): only the fields typed in and not saved, which survive a redraw. The others
// show what is in the file, and editing writes only the typed ones, so that a colleague's change stays.
(function (root) {
  "use strict";
  var space = (root.PlafondControl = root.PlafondControl || {});
  var MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var BAD_AMOUNT = " must be an amount such as 875,20, without € or thousands separators.";

  // what the empty form shows
  function blank(app) {
    var values = { name: "", email: "", since: app.currentMonth(), from: "1" };
    space.calc.CATEGORIES.forEach(function (c) { values["a_" + c.key] = ""; });
    return values;
  }

  function render(container, app, params) {
    var doc = container.ownerDocument, win = doc.defaultView, filenames = root.PerDiemEngine.filenames;
    var people = app.state.data.people.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    var edited = people.find(function (p) { return p.id === params.edit; });
    if (params.edit && !edited) { // removed: what was being typed about them goes with them
      delete params.edit;
      delete params.draft;
    }

    // Text from the data file only ever goes in as textContent.
    function el(tag, text, parent) {
      var node = doc.createElement(tag);
      if (text) node.textContent = text;
      if (parent) parent.appendChild(node);
      return node;
    }

    function button(text, parent, onClick) {
      var node = el("button", text, parent);
      node.type = "button";
      node.addEventListener("click", onClick);
      return node;
    }

    function field(label, key, type, value, parent) {
      var id = "person-" + key;
      var wrap = el("label", label, parent), input = el("input", "", wrap);
      input.id = id;
      input.type = type;
      input.className = "fld";
      input.autocomplete = "off";
      input.value = value;
      input.setAttribute("data-key", id);
      input.addEventListener("input", function () {
        (params.draft || (params.draft = {}))[key] = input.value;
      });
      return input;
    }

    // Saves; resolves to whether it did. The fields stay usable, so that nothing typed is dropped.
    async function save(change) {
      var controls = container.querySelectorAll("button"), saved = false;
      function disable(on) { controls.forEach(function (c) { c.disabled = on; }); }
      disable(true);
      try {
        saved = await app.mutate(change);
      } catch (e) {
        app.message("Your change could not be saved. Press Reload and try again.");
      } finally {
        disable(false);
      }
      return saved;
    }

    function remove(person) {
      if (!win.confirm("Remove " + person.name + "? Their plafonds, balances and manual entries are deleted " +
        "from PlafondControl.json. Report PDFs are not touched.")) return;
      save(function (data) {
        data.people = data.people.filter(function (p) { return p.id !== person.id; });
      });
    }

    var list = el("section", "", container);
    list.className = "card";
    el("h2", "People", list);
    if (!people.length) {
      el("p", "No people yet.", list).className = "empty";
    } else {
      var table = el("table", "", list), head = el("tr", "", el("thead", "", table));
      ["Name", "Email", "Track since", ""].forEach(function (title) { el("th", title, head); });
      var body = el("tbody", "", table);
      people.forEach(function (person) {
        var row = el("tr", "", body);
        el("td", person.name, row);
        el("td", person.email, row);
        el("td", person.since, row);
        var actions = el("td", "", row);
        actions.className = "row-actions";
        button("Edit", actions, function () {
          app.message("");
          app.show("people", { edit: person.id });
        });
        button("Remove", actions, function () { remove(person); });
      });
    }

    var card = el("section", "", container);
    card.className = "card";
    el("h2", edited ? "Edit person" : "Add person", card);
    var form = el("form", "", card);
    form.id = "person-form";
    form.noValidate = true;
    var shown = Object.assign(edited ? { name: edited.name, email: edited.email || "", since: edited.since }
      : blank(app), params.draft);
    var name = field("Name", "name", "text", shown.name, form);
    // a text field, because the caret of an email field cannot be put back after a redraw
    var email = field("Email", "email", "text", shown.email, form);
    email.inputMode = "email";
    var since = field("Track since", "since", "month", shown.since, form);
    var year = app.currentMonth().slice(0, 4), yearly = [], from;
    if (!edited) {
      var block = el("fieldset", "", form);
      el("legend", "Yearly plafond " + year + " (optional)", block);
      el("p", "Each amount is split into equal monthly values from the month chosen to December; you can " +
        "change any month afterwards.", block).className = "note";
      space.calc.CATEGORIES.forEach(function (c) {
        var input = field(c.label, "a_" + c.key, "text", shown["a_" + c.key], block);
        input.inputMode = "decimal";
        yearly.push({ category: c, input: input });
      });
      from = el("select", "", el("label", "From", block));
      from.id = "person-from";
      from.className = "fld";
      MONTHS.forEach(function (name, i) { el("option", name, from).value = String(i + 1); });
      from.value = shown.from;
      from.addEventListener("change", function () { (params.draft || (params.draft = {})).from = from.value; });
    }
    var submit = el("button", edited ? "Save" : "Add", form);
    submit.type = "submit";
    submit.className = "primary";
    if (edited) button("Cancel", form, function () {
      app.message("");
      app.show("people");
    });

    // The file name ties a person to their reports, so two people cannot share one.
    function problem(values) {
      var stem = filenames.stem(values.name);
      if (!stem) return "Enter a name with at least two letters (A-Z).";
      var other = people.find(function (p) {
        return p !== edited && filenames.stem(p.name).toLowerCase() === stem.toLowerCase();
      });
      if (other) return other.name + " already uses the same file name (" + stem + ").";
      if (!MONTH.test(values.since)) return "Choose the month to track since.";
      return "";
    }

    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      var values = { name: name.value.trim(), email: email.value.trim(), since: since.value };
      var wrong = problem(values);
      app.message(wrong);
      if (wrong) return;
      var plafond = {}, bad = yearly.find(function (one) {
        var typed = one.input.value.trim();
        if (!typed) return false;
        var cents = space.calc.parseAmount(typed);
        if (cents === null) return true;
        plafond[one.category.key] = space.calc.distribute(cents, Number(from.value));
        return false;
      });
      if (bad) {
        app.message(bad.category.label + BAD_AMOUNT);
        return;
      }
      var years = {};
      if (Object.keys(plafond).length) years[year] = { plafond: plafond };
      var id = edited ? edited.id : app.newId(), submitted = JSON.stringify(params.draft), changes = {};
      Object.keys(params.draft || {}).forEach(function (key) { changes[key] = values[key]; });
      var saved = await save(function (data) {
        if (!edited) {
          data.people.push(Object.assign({ id: id }, values, { noExpenses: [], years: years }));
          return;
        }
        data.people.forEach(function (p) { if (p.id === id) Object.assign(p, changes); });
      });
      // an empty form again, unless the screen was left or something else was typed meanwhile
      if (saved && app.showing(params) && JSON.stringify(params.draft) === submitted) {
        app.show("people");
      }
    });
  }

  // something typed in the form differs from what it showed when empty or from the person's data
  function unsaved(app, params) {
    var edited = app.state.data.people.find(function (p) { return p.id === params.edit; });
    var shown = edited ? { name: edited.name, email: edited.email || "", since: edited.since }
      : blank(app);
    return Object.keys(params.draft || {}).some(function (key) { return params.draft[key] !== shown[key]; });
  }

  (space.views = space.views || {}).people = { label: "People", render: render, unsaved: unsaved };
})(typeof self !== "undefined" ? self : this);
