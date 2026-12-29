// Overview screen (spec §5.2): one row per person with the two reports of the chosen month, the
// alert of everything missing, and the files that belong to nobody, were not recognised or lie outside
// the report folders.
// Registers itself in PlafondControl.views.overview. The chosen month is kept in params.month
// ("YYYY-MM"), which the app passes again when it draws the screen after a save or a reload, and in
// app.overviewMonth, for when the screen is opened again.
// The person screen is PlafondControl.views.person, params {id, year, month}.
(function (root) {
  "use strict";
  var space = (root.PlafondControl = root.PlafondControl || {});
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var CHOSEN = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/; // not the partial years of a month being typed
  var KINDS = [{ kind: "perdiem", title: "Per Diem Report" }, { kind: "expenses", title: "Expense Report" }];
  var LABELS = { submitted: "Submitted", versions: "Several versions", missing: "Missing", unread: "Not read",
    no_expenses: "No expenses", not_due: "Not due yet", untracked: "—" };

  function monthKey(year, month) { return year + "-" + ("0" + month).slice(-2); }

  function render(container, app, params) {
    var doc = container.ownerDocument, state = app.state, index = state.index;
    var people = state.data.people.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    if (!CHOSEN.test(params.month)) params.month = app.overviewMonth || app.currentMonth();

    // Text from the data file and the folder only ever goes in as textContent.
    function el(tag, text, parent, className) {
      var node = doc.createElement(tag);
      if (text) node.textContent = text;
      if (className) node.className = className;
      if (parent) parent.appendChild(node);
      return node;
    }

    function statusOf(person, kind, year, month) {
      return space.calc.status(person, kind, year, month, index, app.today, state.missing);
    }

    // One line per person and report, with every month that is missing since the person is tracked.
    function missingLines() {
      var lines = [], last = app.currentMonth(); // a later month is never past its deadline
      people.forEach(function (person) {
        KINDS.forEach(function (k) {
          var months = [], year = Number(person.since.slice(0, 4)), month = Number(person.since.slice(5));
          while (monthKey(year, month) <= last) {
            if (statusOf(person, k.kind, year, month) === "missing") months.push(MONTHS[month - 1] + " " + year);
            if (++month > 12) { month = 1; year++; }
          }
          if (months.length) lines.push(person.name + " — " + k.title + ": " + months.join(", "));
        });
      });
      return lines;
    }

    function list(parent, lines) {
      var ul = el("ul", "", parent);
      lines.forEach(function (line) { el("li", line, ul); });
    }

    function fileList(id, title, files) {
      if (!files.length) return;
      var card = el("section", "", container, "card");
      card.id = id;
      el("h2", title, card);
      list(card, files.map(function (f) { return f.path || f; }));
    }

    // Saves a "No expenses" tick; the box goes back if it was not saved.
    async function setNoExpenses(box, personId, key) {
      var on = box.checked, saved = false;
      // not the month field: what is typed in it must not be dropped
      var controls = container.querySelectorAll("button, input[type=checkbox]");
      function disable(off) { controls.forEach(function (c) { c.disabled = off; }); }
      disable(true);
      try {
        saved = await app.mutate(function (data) {
          data.people.forEach(function (p) {
            if (p.id !== personId) return;
            var months = (p.noExpenses || []).filter(function (m) { return m !== key; });
            if (on) months.push(key);
            p.noExpenses = months.sort();
          });
        });
      } catch (e) {
        app.message("Your change could not be saved. Press Reload and try again.");
      } finally {
        if (!saved) box.checked = !on;
        disable(false);
      }
    }

    function reportCell(row, person, kind, year, month) {
      var cell = el("td", "", row), status = statusOf(person, kind, year, month);
      var found = index.get(person.id, kind, year, month);
      el("span", LABELS[status], cell, "state state-" + status);
      if (status === "unread") el("span", space.reader.reasons[found.report.reason], cell, "note reason");
      if (found) {
        if (found.others.length) {
          el("div", "Counts: " + found.file.name, cell, "note");
          el("div", "Not counted: " + found.others.join(", "), cell, "note");
        }
        found.warnings.forEach(function (w) { el("div", w, cell, "note warning"); });
      } else if (kind === "expenses") {
        var key = monthKey(year, month), label = el("label", "", cell, "note"), box = el("input", "", label);
        box.type = "checkbox";
        box.checked = (person.noExpenses || []).indexOf(key) >= 0;
        label.appendChild(doc.createTextNode("No expenses this month"));
        box.addEventListener("change", function () { setNoExpenses(box, person.id, key); });
      }
    }

    function drawRows(body) {
      var year = Number(params.month.slice(0, 4)), month = Number(params.month.slice(5));
      body.textContent = "";
      people.forEach(function (person) {
        var row = el("tr", "", body), who = el("td", "", row);
        if (KINDS.some(function (k) { return statusOf(person, k.kind, year, month) === "missing"; })) {
          var sign = el("span", "\u26a0", who, "missing-sign");
          sign.title = "Report missing";
          sign.setAttribute("role", "img");
          sign.setAttribute("aria-label", "Report missing");
        }
        var name = el("button", person.name, who, "link");
        name.type = "button";
        name.addEventListener("click", function () {
          if (!space.views.person) return;
          app.message("");
          app.show("person", { id: person.id, year: Number(params.month.slice(0, 4)),
            month: Number(params.month.slice(5)) });
        });
        KINDS.forEach(function (k) { reportCell(row, person, k.kind, year, month); });
      });
    }

    var lines = missingLines();
    if (lines.length) {
      var alert = el("div", "", container, "error");
      alert.id = "overview-alert";
      alert.setAttribute("role", "alert");
      el("strong", "Missing reports", alert);
      list(alert, lines);
    }

    var card = el("section", "", container, "card");
    var head = el("div", "", card, "card-head");
    el("h2", "Overview", head);
    var chooser = el("label", "Month", head, "month-choice"), input = el("input", "", chooser, "fld");
    input.id = "overview-month";
    input.type = "month";
    input.value = params.month;
    input.setAttribute("data-key", "overview-month");
    if (!people.length) {
      el("p", "No people yet. Add them on the People screen.", card, "empty");
      input.disabled = true;
    } else {
      var table = el("table", "", card, "overview-table"), titles = el("tr", "", el("thead", "", table));
      el("th", "Name", titles);
      KINDS.forEach(function (k) { el("th", k.title, titles); });
      var body = el("tbody", "", table);
      drawRows(body);
      // only the rows are drawn again, so that the field keeps the focus while it is being typed in
      input.addEventListener("change", function () {
        if (!CHOSEN.test(input.value)) return;
        params.month = app.overviewMonth = input.value;
        drawRows(body);
      });
    }

    fileList("overview-stray", "Not counted: reports outside the report folders", state.stray);
    if (state.stray.length) {
      el("p", "Move them into the Per Diem Reports or Expense Reports folder, then press Reload.",
        doc.getElementById("overview-stray"), "note warning");
    }
    fileList("overview-unassigned", "Unassigned files", index.unassigned);
    fileList("overview-unknown", "Old or unknown format", index.unknown);
  }

  (space.views = space.views || {}).overview = { label: "Overview", render: render };
})(typeof self !== "undefined" ? self : this);
