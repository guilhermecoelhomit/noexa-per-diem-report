// Person screen (spec §5.3), of one year, in three tabs: Summary (the reports of the chosen month, the year
// by category, the Summary), Plafond (yearly amounts to distribute, the editable monthly table) and
// Presented (with the detail of a value and the manual entries).
// Registers itself in PlafondControl.views.person, without a menu label. params: {id, year, month} (the
// chosen month: its reports, Summary "Current month" and the red values; the current one when not given);
// the screen adds
//   tab, from (month the yearly amounts are distributed from), detail {month, category},
//   drafts {cell or yearly field: text typed and not saved}, pending {cell: cents on their way
//   to the file}, manual (the unfinished new entry), adding (the entry being saved), button,
//   generating (a PDF is being made).
// The app passes the same params again after a save, which is how what was typed survives the redraw.
// Text fields stay usable during a save, so that no key is dropped, and so do buttons, so that no click is:
// saves are queued. Selects do not. How many saves are running is app.state.saving.
(function (root) {
  "use strict";
  var space = (root.PlafondControl = root.PlafondControl || {});
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var BAD_AMOUNT = "Enter an amount such as 875,20 or -12,50, without € or thousands separators.";
  var NOTHING_TYPED = "Type a yearly amount in at least one category, then press Distribute.";
  // the class of a deviation: under the plafond in green, over it in red, nothing in neither
  function toned(cents) { return cents > 0 ? "num positive" : cents < 0 ? "num negative" : "num"; }
  var TABS = [["summary", "Summary"], ["plafond", "Plafond"], ["presented", "Presented"]];
  var NOT_SAVED = "Your change could not be saved. Press Reload and try again.";
  var UNSAVED = "A typed value is not saved. Save, correct or clear it, then press Generate PDF again.";
  var INCOMPLETE = "Some reports are missing or could not be read. Generate anyway?";
  var PDF_FAILED = "Could not create the PDF. Press Generate PDF again.";
  var REPORTS = { perdiem: "Per Diem Report", expenses: "Expense Report" };
  // the categories each report gives money to
  var FILLED = { perdiem: ["perdiem", "bonus", "kms"], expenses: ["expenses"] };

  function render(container, app, params) {
    var doc = container.ownerDocument, win = doc.defaultView, calc = space.calc, index = app.state.index;
    var person = app.state.data.people.find(function (p) { return p.id === params.id; });

    // Text from the data file and the reports only ever goes in as textContent.
    function el(tag, text, parent, className) {
      var node = doc.createElement(tag);
      if (text) node.textContent = text;
      if (className) node.className = className;
      if (parent) parent.appendChild(node);
      return node;
    }

    function button(text, parent, onClick, className) {
      var node = el("button", text, parent, className);
      node.type = "button";
      if (onClick) node.addEventListener("click", onClick);
      return node;
    }

    function card(id, title, parent) {
      var section = el("section", "", parent || container, "card");
      section.id = id;
      if (title) el("h2", title, section);
      return section;
    }

    // A table inside its own scroll box: the screen is narrower than thirteen columns of money.
    function table(parent, titles) {
      var node = el("table", "", el("div", "", parent, "table-scroll"));
      var head = el("tr", "", el("thead", "", node));
      titles.forEach(function (title) { el("th", title, head); });
      return el("tbody", "", node);
    }

    function select(label, id, options, value, parent, onChange) {
      var node = el("select", "", el("label", label, parent), "fld");
      node.id = id;
      options.forEach(function (o) { el("option", o[1], node).value = o[0]; });
      node.value = value;
      node.addEventListener("change", function () { onChange(node.value); });
      return node;
    }

    function money(cents) { return calc.formatAmount(cents); }
    // without the euro sign, which calc.parseAmount refuses
    function plain(cents) { return money(cents).replace(" €", ""); }
    function label(key) { return calc.CATEGORIES.find(function (c) { return c.key === key; }).label; }

    if (!person) {
      el("p", "This person is no longer in the file.", card("person-head"), "empty");
      return;
    }

    var now = app.currentMonth(), thisYear = Number(now.slice(0, 4));
    function defaultMonth(year) { return year < thisYear ? 12 : year > thisYear ? 1 : Number(now.slice(5)); }
    if (!params.year) params.year = thisYear;
    if (!params.month) params.month = defaultMonth(params.year);
    var drafts = params.drafts || (params.drafts = {});
    var draft = params.manual || (params.manual = { category: "perdiem", month: "", value: "", note: "" });
    var pending = params.pending || (params.pending = {});
    var year = params.year, result = calc.year(person, index, year, params.month);
    var data = (person.years || {})[year] || {};

    // only if the screen on show is still this one, for this person
    function again() { if (app.showing(params)) app.show("person", params); }
    // the same after a change that was not saved, which may have ended with a button being pressed
    function restore() { return app.released().then(again); }

    function lock() {
      [].forEach.call(container.querySelectorAll("select"), function (c) {
        if (c.disabled) return;
        c.disabled = true;
        c.setAttribute("data-locked", "");
      });
    }

    function unlock() {
      [].forEach.call(container.querySelectorAll("[data-locked]"), function (c) {
        c.disabled = false;
        c.removeAttribute("data-locked");
      });
    }

    // Saves a change to this person's year; resolves to whether it was saved.
    async function save(change) {
      // one tick, so that the focus the user is moving (Tab, click) has arrived; another field can still be
      // left in that time, and its save is queued after this one
      var ended = app.saveStarted();
      await new Promise(function (done) { win.setTimeout(done, 0); });
      // the message of this save must not move a button that is being clicked
      await app.released();
      var active = doc.activeElement;
      params.button = active && active.tagName === "BUTTON" && container.contains(active)
        ? active.getAttribute("data-key") : null;
      if (app.view === "person") lock();
      var saved = false;
      try {
        saved = await app.mutate(function (file) {
          var p = file.people.find(function (one) { return one.id === person.id; });
          if (!p) return;
          if (!p.years) p.years = {};
          change(p.years[year] || (p.years[year] = {}));
        });
      } catch (e) {
        app.message(NOT_SAVED);
      } finally {
        ended();
        if (!app.state.saving) unlock(); // of whichever screen is drawn here now
      }
      if (!saved) await app.released(); // the caller draws the screen again
      // a button is drawn anew; fields are given theirs back by the app
      if (app.showing(params) && params.button && (!doc.activeElement || doc.activeElement === doc.body)) {
        var node = container.querySelector("[data-key='" + params.button + "']");
        if (node) node.focus();
      }
      return saved;
    }

    // ---- head ----
    // one row, so that the tables start high up: name and email, year and month, Generate PDF
    var head = card("person-head"), title = el("div", "", head, "person-name");
    head.classList.add("person-bar");
    el("h2", person.name, title);
    if (person.email) el("p", person.email, title, "note");
    var month = params.month; // the month of the tables drawn here, and of their PDF

    // a report up to the month that would leave its totals too low
    function incomplete() {
      for (var m = 1; m <= month; m++) {
        var found = Object.keys(REPORTS).some(function (kind) {
          // no folder list: a reports folder that is not there must be asked about too
          var status = calc.status(person, kind, year, m, index, app.today, []);
          return status === "missing" || status === "unread";
        });
        if (found) return true;
      }
      return false;
    }

    // typed on this screen and not in the file, so not in the PDF
    function notInPdf() {
      return !!draft.value.trim() || Object.keys(drafts).some(function (id) { return id.indexOf(year + "|") === 0; });
    }

    // of the screen as it is drawn now
    async function generate() {
      var refused = notInPdf() ? UNSAVED : "";
      app.message(refused);
      if (refused || (incomplete() && !win.confirm(INCOMPLETE))) return;
      try {
        var base64 = await space.pdf.build(root.PDFLib, root.fontkit,
          { person: person, year: year, month: month, result: result });
        await root.PerDiemEngine.download.savePdf(base64, space.pdf.fileName(person, year, month));
      } catch (e) {
        app.message(PDF_FAILED);
      }
    }
    params.generate = generate;

    // Clicked while something is being saved (leaving a field does that), it waits and then draws from the
    // saved data; not when the save failed, or another screen, year or month was chosen meanwhile.
    var chooser = el("div", "", head, "choices");
    button("Generate PDF", head, async function () {
      if (params.generating) return;
      params.generating = true;
      var chosen = params.year + "-" + params.month, failures = app.state.failures;
      try {
        if (app.state.saving) await app.saved();
        if (!app.showing(params) || params.year + "-" + params.month !== chosen) return;
        if (app.state.failures === failures) await params.generate();
        else if (doc.getElementById("message").hidden) app.message(NOT_SAVED);
      } finally {
        params.generating = false;
      }
    }, "primary");
    var years = Object.keys(person.years || {}).map(Number)
      .concat(Number(person.since.slice(0, 4)), thisYear, year);
    var first = Math.min.apply(null, years) - 1, last = Math.max.apply(null, years.concat(thisYear + 1));
    var yearList = [];
    for (var y = first; y <= last; y++) yearList.push([String(y), String(y)]);
    select("Year", "person-year", yearList, String(year), chooser, function (value) {
      params.year = Number(value);
      params.month = defaultMonth(params.year);
      params.detail = null;
      again();
    });
    var monthList = MONTHS.map(function (name, i) { return [String(i + 1), name]; });
    select("Month", "person-month", monthList, String(params.month), chooser, function (value) {
      params.month = Number(value);
      again();
    });

    // ---- tabs ----
    // all three are drawn and two hidden, so that changing tab loses nothing typed
    if (!params.tab) params.tab = "summary";
    var bar = el("div", "", container, "tabs"), panels = {}, tabs = {};
    bar.setAttribute("role", "tablist");
    function choose(key) {
      params.tab = key;
      TABS.forEach(function (t) {
        tabs[t[0]].setAttribute("aria-selected", String(t[0] === key));
        panels[t[0]].hidden = t[0] !== key;
      });
    }
    TABS.forEach(function (t) {
      var tab = tabs[t[0]] = button(t[1], bar, function () { choose(t[0]); });
      tab.setAttribute("role", "tab");
      tab.setAttribute("data-key", "tab|" + t[0]);
      var panel = panels[t[0]] = el("div", "", container, "panel");
      panel.id = "panel-" + t[0];
      panel.setAttribute("role", "tabpanel");
    });
    choose(params.tab);

    // ---- reports not read ----
    // they add nothing to the totals, which must not go unnoticed
    var unread = [], marked = {};
    MONTHS.forEach(function (name, i) {
      Object.keys(REPORTS).forEach(function (kind) {
        var found = index.get(person.id, kind, year, i + 1);
        if (!found || found.report.ok) return;
        unread.push(REPORTS[kind] + ", " + name + " " + year + ": " + found.file.name + " (" +
          space.reader.reasons[found.report.reason] + ")");
        FILLED[kind].forEach(function (category) { marked[category + "|" + (i + 1)] = true; });
      });
    });
    if (unread.length) {
      var warning = card("person-unread", "Reports not read", panels.summary);
      el("p", "Nothing from these is counted, so the totals may be too low. The cells concerned are " +
        "shaded amber on the Presented tab.", warning, "note warning");
      var items = el("ul", "", warning);
      unread.forEach(function (line) { el("li", line, items); });
    }

    // ---- reports outside the report folders ----
    var mine = (root.PerDiemEngine.filenames.stem(person.name) || "").toLowerCase();
    var stray = app.state.stray.filter(function (name) {
      return space.folder.parseName(name).stem.toLowerCase() === mine;
    });
    if (stray.length) {
      var outside = card("person-stray", "Reports outside the report folders", panels.summary);
      el("p", "These are in the root of the chosen folder, so they are not counted. Move them into the " +
        "report folders, then press Reload.", outside, "note warning");
      var strayList = el("ul", "", outside);
      stray.forEach(function (name) { el("li", name, strayList); });
    }

    // ---- the reports of the chosen month ----
    var reports = card("person-reports", "Reports — " + MONTHS[month - 1] + " " + year, panels.summary);
    var reportRows = table(reports, ["Report", "Status", "File", "Counted"]), reportNotes = [];
    var STATUS = { submitted: "Read", versions: "Read", missing: "Missing", unread: "Not read",
      no_expenses: "No expenses", not_due: "Not due yet", untracked: "Not tracked" };
    Object.keys(REPORTS).forEach(function (kind) {
      var status = calc.status(person, kind, year, month, index, app.today, app.state.missing);
      var found = index.get(person.id, kind, year, month), counted = "";
      var text = STATUS[status];
      if (status === "unread") text += " (" + space.reader.reasons[found.report.reason] + ")";
      if (found && found.report.ok) {
        counted = FILLED[kind].map(function (category) {
          var cents = result.detail.reduce(function (sum, d) {
            var here = !d.excluded && d.month === month && d.category === category && d.source === found.file.name;
            return here ? sum + d.cents : sum;
          }, 0);
          return cents ? label(category) + " " + money(cents) : "";
        }).filter(Boolean).join(" · ") || "Nothing counted";
      }
      if (found) {
        found.warnings.forEach(function (w) { reportNotes.push(REPORTS[kind] + ": " + w); });
        if (found.others.length) reportNotes.push(REPORTS[kind] + " — Not counted: " + found.others.join(", "));
      }
      var tr = el("tr", "", reportRows);
      el("td", REPORTS[kind], tr);
      el("span", text, el("td", "", tr), "state state-" + status);
      el("td", found ? found.file.name : "", tr);
      el("td", counted, tr);
    });
    reportNotes.forEach(function (line) { el("p", line, reports, "note warning"); });

    // ---- the year by category, and the Summary ----
    var pair = el("div", "", panels.summary, "pair");
    var byCategory = table(card("person-year-totals", "Year " + year + " by category", pair),
      ["Category", "Plafond", "Presented", "Deviation"]);
    calc.yearRows(result).forEach(function (line) {
      var tr = el("tr", "", byCategory);
      el("td", line.label, tr);
      el("td", money(line.plafond), tr, "num");
      el("td", money(line.presented), tr, "num");
      el("td", money(line.deviation), tr, toned(line.deviation));
    });
    var summaryCard = card("person-summary", "Summary", pair);
    var summary = table(summaryCard, ["", "Plafond", "Presented", "Deviation"]);
    [["Current month", result.summary.current], ["End of year", result.summary.end]].forEach(function (line) {
      var tr = el("tr", "", summary);
      el("td", line[0], tr);
      [line[1].plafond, line[1].presented, line[1].deviation].forEach(function (cents, column) {
        var cell = el("td", calc.formatEuros(cents), tr, "num"); // whole euros
        // the deviation in its two colours; a negative figure elsewhere in red, as in the PDF
        if (column === 2) cell.className = toned(cents);
        else if (cents < 0) cell.className = "num negative";
      });
    });
    el("p", "Current month: January to " + MONTHS[month - 1] + ". Phone is not included.", summaryCard, "note");

    // ---- plafond ----
    var categories = calc.CATEGORIES;
    var split = card("person-distribute", "Yearly plafond " + year, panels.plafond);
    var plafondCard = card("person-plafond", "Monthly plafond " + year, panels.plafond);
    el("p", "Click an amount to change it. Fill ↓ copies it to every month after, up to December.", plafondCard,
      "note");
    var plafond = table(plafondCard,
      ["Month"].concat(categories.map(function (c) { return c.label; })));

    // An amount field: saved when left, if it is an amount and not the one already there.
    function amountField(parent, key, stored, name, write) {
      var input = el("input", "", parent, "fld money");
      input.type = "text";
      input.inputMode = "decimal";
      input.autocomplete = "off";
      input.setAttribute("aria-label", name);
      input.setAttribute("data-key", key);
      var id = year + "|" + key, typed = drafts[id];
      // on disk, or on its way there: asked each time, because a Fill can change it after this is drawn
      function current() { return pending[id] === undefined ? stored : pending[id]; }
      input.value = typed === undefined ? plain(current()) : typed;
      if (typed !== undefined) input.classList.add("invalid");
      input.addEventListener("input", function () {
        drafts[id] = input.value;
        input.setAttribute("data-dirty", "");
      });

      // Takes the text as the new amount. Also on blur: no change event follows text put back by a redraw.
      async function commit() {
        // only what was typed: a field merely passed through may show an older amount than the one being saved
        if (app.redrawing || !input.hasAttribute("data-dirty")) return;
        var cents = calc.parseAmount(input.value);
        if (cents === null) {
          input.classList.add("invalid");
          drafts[id] = input.value;
          app.message(BAD_AMOUNT);
          return;
        }
        delete drafts[id];
        input.removeAttribute("data-dirty");
        var was = input.classList.contains("invalid");
        input.classList.remove("invalid");
        input.value = plain(cents);
        if (cents === current()) {
          if (was) app.message("");
          return;
        }
        pending[id] = cents;
        var saved = await save(function (target) { write(target, cents); });
        if (pending[id] === cents) delete pending[id];
        if (!saved) restore(); // what was not saved must not look saved
      }
      input.addEventListener("change", commit);
      input.addEventListener("blur", function () {
        // the window losing focus (Alt+Tab) also blurs: the field is still being typed in
        if (doc.activeElement !== input) commit();
      });
      return input;
    }

    // The twelve plafonds of a category in the data being saved, made if not there.
    function months(target, category) {
      if (!target.plafond) target.plafond = {};
      return target.plafond[category] || (target.plafond[category] = Array(12).fill(0));
    }

    function fillButton(parent, input, category, month) {
      var node = button("Fill ↓", parent, async function () {
        // a cell not typed in may still show what it had before a save now running, such as another fill
        var id = year + "|p|" + category + "|" + month;
        var typed = input.hasAttribute("data-dirty") || drafts[id] !== undefined;
        var cents = !typed && pending[id] !== undefined ? pending[id] : calc.parseAmount(input.value);
        input.classList.toggle("invalid", cents === null);
        if (cents === null) {
          app.message(BAD_AMOUNT);
          return;
        }
        var ids = [];
        for (var m = month; m <= 12; m++) ids.push(year + "|p|" + category + "|" + m);
        ids.forEach(function (id) {
          delete drafts[id];
          pending[id] = cents;
        });
        input.removeAttribute("data-dirty");
        input.value = plain(cents);
        var saved = await save(function (target) { months(target, category).fill(cents, month - 1); });
        ids.forEach(function (id) { if (pending[id] === cents) delete pending[id]; });
        if (!saved) restore();
      }, "link fill");
      node.setAttribute("data-key", "f|" + category + "|" + month);
      node.title = "Fill to December";
      node.setAttribute("aria-label", node.title);
      // the field being typed in is not left (and saved on its own) just before being filled from
      node.addEventListener("mousedown", function (event) {
        if (doc.activeElement === input) event.preventDefault();
      });
    }

    // ---- yearly amounts ----
    el("p", "Type a yearly amount and press Distribute: it is split into equal monthly values from the month " +
      "chosen to December, and the months before it are set to zero. Only the categories you type in change.",
      split, "note");
    var yearly = el("div", "", split, "yearly");

    function cellId(category, m) { return year + "|p|" + category + "|" + m; }

    // the month as saved, or on its way there
    function monthCents(category, m) {
      var id = cellId(category, m);
      return pending[id] === undefined ? result.plafond[category][m - 1] : pending[id];
    }

    categories.forEach(function (c) {
      var input = el("input", "", el("label", c.label, yearly), "fld money");
      input.type = "text";
      input.inputMode = "decimal";
      input.autocomplete = "off";
      input.setAttribute("data-key", "a|" + c.key);
      var id = year + "|a|" + c.key, sum = 0;
      for (var m = 1; m <= 12; m++) sum += monthCents(c.key, m);
      input.value = drafts[id] === undefined ? plain(sum) : drafts[id];
      function mark() {
        input.classList.toggle("invalid", drafts[id] !== undefined && calc.parseAmount(drafts[id]) === null);
      }
      mark();
      input.addEventListener("input", function () {
        if (input.value.trim()) drafts[id] = input.value;
        else delete drafts[id]; // emptied: no yearly amount
        input.setAttribute("data-dirty", "");
        input.classList.remove("invalid");
      });
      input.addEventListener("change", mark);
    });

    var fromList = MONTHS.map(function (name, i) { return [String(i + 1), name]; });
    var fromChoice = select("From", "person-from", fromList, String(params.from || 1), yearly, function (value) {
      params.from = Number(value);
    });

    // Something typed on this screen, for this year, that is not an amount.
    function invalidTyped() {
      return Object.keys(drafts).some(function (id) {
        return id.indexOf(year + "|") === 0 && calc.parseAmount(drafts[id]) === null;
      });
    }

    // of the screen as it is drawn now
    async function spread() {
      var from = Number(fromChoice.value), typed = {}, values = {}, replaced = [];
      categories.forEach(function (c) {
        var id = year + "|a|" + c.key;
        if (drafts[id] !== undefined) typed[c.key] = drafts[id];
      });
      var wrong = invalidTyped();
      app.message(wrong ? BAD_AMOUNT : Object.keys(typed).length ? "" : NOTHING_TYPED);
      if (wrong || !Object.keys(typed).length) return;
      Object.keys(typed).forEach(function (category) {
        values[category] = calc.distribute(calc.parseAmount(typed[category]), from);
        var overwrites = values[category].some(function (cents, i) {
          // a month typed and not saved yet is there too
          var draft = drafts[cellId(category, i + 1)];
          var old = draft === undefined ? monthCents(category, i + 1) : calc.parseAmount(draft);
          return old !== 0 && old !== cents;
        });
        if (overwrites) replaced.push(label(category));
      });
      var zeroed = from === 1 ? "" : " " + (from === 2 ? "Jan" : "Jan–" + MONTHS[from - 2]) +
        " will be set to zero.";
      if (replaced.length && !win.confirm("Replace the monthly values of " + year + " already there for " +
        replaced.join(", ") + "?" + zeroed)) return;
      Object.keys(values).forEach(function (category) {
        delete drafts[year + "|a|" + category];
        values[category].forEach(function (cents, i) {
          delete drafts[cellId(category, i + 1)];
          pending[cellId(category, i + 1)] = cents;
        });
      });
      var saved = await save(function (target) {
        Object.keys(values).forEach(function (category) {
          var list = months(target, category);
          values[category].forEach(function (cents, i) { list[i] = cents; });
        });
      });
      Object.keys(values).forEach(function (category) {
        values[category].forEach(function (cents, i) {
          var id = cellId(category, i + 1);
          if (pending[id] === cents) delete pending[id];
        });
        // not saved: the yearly amount stays, to be tried again
        var id = year + "|a|" + category;
        if (!saved && drafts[id] === undefined) drafts[id] = typed[category];
      });
      if (!saved) restore(); // a successful save has already drawn the screen
    }
    params.spread = spread;

    // Pressed while something is being saved, it waits and then works from the saved data, so that nothing
    // that arrived meanwhile is replaced without asking; not when that save failed, or another screen or
    // year was chosen.
    var distribute = button("Distribute", yearly, async function () {
      // a second press while the first is waiting or being saved
      var typed = Object.keys(drafts).some(function (id) { return id.indexOf(year + "|a|") === 0; });
      if (params.distributing || (!typed && app.state.saving)) return;
      params.distributing = true;
      var chosen = params.year, failures = app.state.failures, run;
      try {
        if (app.state.saving) await app.saved();
        if (!app.showing(params) || params.year !== chosen) return;
        if (app.state.failures === failures) run = params.spread();
        else if (doc.getElementById("message").hidden) app.message(NOT_SAVED);
      } finally {
        params.distributing = false;
      }
      await run;
    }, "primary");
    distribute.setAttribute("data-key", "distribute");

    var balance = el("tr", "", plafond);
    el("td", "Balance " + (year - 1), balance);
    categories.forEach(function (c) {
      amountField(el("td", "", balance), "o|" + c.key, result.opening[c.key], c.label + " balance " + (year - 1),
        function (target, cents) {
          if (!target.opening) target.opening = {};
          target.opening[c.key] = cents;
        });
    });
    MONTHS.forEach(function (name, i) {
      var tr = el("tr", "", plafond);
      el("td", name, tr);
      categories.forEach(function (c) {
        var cell = el("td", "", tr, "edit");
        var input = amountField(cell, "p|" + c.key + "|" + (i + 1), result.plafond[c.key][i],
          c.label + " " + name + " " + year, function (target, cents) { months(target, c.key)[i] = cents; });
        if (i < 11) fillButton(cell, input, c.key, i + 1);
      });
    });
    var totals = calc.plafondTotals(result), totalRow = el("tr", "", plafond, "total-row");
    el("td", "Plafond " + year, totalRow);
    categories.forEach(function (c) { el("td", money(totals[c.key]), totalRow, "num"); });

    // ---- real presented ----
    var titles = ["Month"].concat(categories.map(function (c) { return c.label; }), "Accumulated (excl. Phone)");
    var presentedCard = card("person-presented", "Real Presented " + year, panels.presented);
    var presented = table(presentedCard, titles);
    MONTHS.forEach(function (name, i) {
      var tr = el("tr", "", presented);
      el("td", name, tr);
      categories.forEach(function (c) {
        var cell = el("td", "", tr, result.deviation[c.key][i] < 0 ? "num over" : "num");
        if (marked[c.key + "|" + (i + 1)]) {
          cell.classList.add("unread");
          cell.title = "A report of this month was not read";
        }
        if (!result.presented[c.key][i]) cell.classList.add("zero");
        var value = button(money(result.presented[c.key][i]), cell, function () {
          params.detail = { month: i + 1, category: c.key };
          drawDetail();
          if (detail.scrollIntoView) detail.scrollIntoView({ block: "nearest" });
        }, "link");
        value.setAttribute("data-key", "d|" + c.key + "|" + (i + 1));
      });
      el("td", money(result.accPresented[i]), tr,
        i < month ? toned(result.accPlafond[i] - result.accPresented[i]) : "num");
    });
    var presentedTotal = el("tr", "", presented, "total-row");
    el("td", "Total " + year, presentedTotal);
    categories.forEach(function (c) { el("td", money(result.totals.presented[c.key]), presentedTotal, "num"); });
    el("td", money(result.accPresented[11]), presentedTotal, "num");

    // ---- detail ----
    var detail = card("person-detail", "", panels.presented);

    function drawDetail() {
      var chosen = params.detail;
      detail.hidden = !chosen;
      detail.textContent = "";
      if (!chosen) return;
      var when = MONTHS[chosen.month - 1] + " " + year;
      el("h2", "Detail — " + label(chosen.category) + ", " + when, detail);
      // a report that was not read adds nothing, which must not look like nothing was presented
      var kind = chosen.category === "expenses" ? "expenses"
        : ["perdiem", "bonus", "kms"].indexOf(chosen.category) >= 0 ? "perdiem" : null;
      var found = kind && index.get(person.id, kind, year, chosen.month);
      if (found && !found.report.ok) {
        el("p", found.file.name + " was not read, so nothing from it is counted.", detail, "note warning");
      }
      var lines = result.detail.filter(function (d) {
        return d.month === chosen.month && d.category === chosen.category;
      });
      if (!lines.length) {
        el("p", "Nothing in " + label(chosen.category) + " for " + when + ".", detail, "empty");
        return;
      }
      var body = table(detail, ["Source", "Note", "Amount", ""]);
      lines.forEach(function (d) {
        var tr = el("tr", "", body);
        el("td", d.source, tr);
        el("td", d.note, tr);
        el("td", money(d.cents), tr, "num");
        el("td", d.excluded ? "Excluded (project)" : "", tr);
      });
    }
    drawDetail();

    // ---- manual entries ----
    var manual = card("person-manual", "Manual entries", panels.presented);
    panels.presented.insertBefore(manual, presentedCard); // on top, as the yearly plafond is on its tab
    var entries = (data.manual || []).slice().sort(function (a, b) { return a.month - b.month; });
    if (!entries.length) {
      el("p", "No manual entries in " + year + ".", manual, "empty");
    } else {
      var list = table(manual, ["Month", "Category", "Amount", "Note", ""]);
      entries.forEach(function (entry) {
        var tr = el("tr", "", list);
        el("td", MONTHS[entry.month - 1], tr);
        el("td", label(entry.category), tr);
        el("td", money(entry.cents), tr, "num");
        el("td", entry.note, tr);
        button("Delete", el("td", "", tr, "row-actions"), function () {
          var what = label(entry.category) + ", " + MONTHS[entry.month - 1] + " " + year + ", " +
            money(entry.cents) + (entry.note ? " (" + entry.note + ")" : "");
          if (!win.confirm("Delete this manual entry? " + what)) return;
          save(function (target) {
            target.manual = (target.manual || []).filter(function (m) { return m.id !== entry.id; });
          });
        });
      });
    }

    var form = el("form", "", manual);
    form.id = "manual-form";
    form.noValidate = true;

    // Keeps what is typed in params, so that a redraw does not lose it.
    function keep(node, field) {
      node.setAttribute("data-key", "m|" + field);
      var read = function () { draft[field] = node.value; };
      node.addEventListener("input", read);
      node.addEventListener("change", read);
      return node;
    }

    function textField(name, id, field) {
      var input = el("input", "", el("label", name, form), "fld");
      input.id = id;
      input.type = "text";
      input.autocomplete = "off";
      input.value = draft[field];
      return keep(input, field);
    }

    keep(select("Category", "manual-category", categories.map(function (c) { return [c.key, c.label]; }),
      draft.category, form, function () {}), "category");
    keep(select("Month", "manual-month", monthList, draft.month || String(params.month), form, function () {}),
      "month");
    var value = textField("Amount", "manual-value", "value");
    value.inputMode = "decimal";
    var note = textField("Note", "manual-note", "note");
    var add = el("button", "Add", form, "primary");
    add.type = "submit";

    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      var submitted = { value: value.value, note: note.value };
      var month = Number(form.querySelector("#manual-month").value);
      var category = form.querySelector("#manual-category").value;
      // the same entry submitted again while it is being saved; another one is queued
      var key = JSON.stringify([submitted, month, category]);
      if (params.adding === key) return;
      var cents = calc.parseAmount(value.value);
      app.message(cents === null ? BAD_AMOUNT : "");
      if (cents === null) return;
      var entry = { id: app.newId(), month: month, category: category, cents: cents, note: note.value.trim() };
      params.adding = key;
      var saved = await save(function (target) { (target.manual || (target.manual = [])).push(entry); });
      // an entry submitted after this one owns the form: its amount stays until it is saved
      if (params.adding !== key) return;
      params.adding = null;
      if (!saved) return;
      // emptied, unless something else was typed meanwhile
      Object.keys(submitted).forEach(function (field) {
        if (draft[field] !== submitted[field]) return;
        draft[field] = "";
        // the form on screen now was drawn during the save, with what was just added
        var input = app.showing(params) && container.querySelector("#manual-" + field);
        if (input) input.value = "";
      });
    });

    if (app.state.saving) { // drawn while a save is running, of this screen or of another
      lock();
      app.saved().then(unlock);
    }
  }

  function unsaved(app, params) {
    var manual = params.manual;
    return Object.keys(params.drafts || {}).length > 0 || !!manual && !!(manual.value + manual.note).trim();
  }

  (space.views = space.views || {}).person = { render: render, unsaved: unsaved };
})(typeof self !== "undefined" ? self : this);
