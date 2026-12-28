// Plafond Control calculations (spec §4 and §5.2): pure functions, money in integer cents, months 1-12.
//   calc.CATEGORIES                     [{key, label}] in screen order
//   calc.parseAmount(string) -> cents | null            calc.formatAmount(cents) -> "875,20 €"
//   calc.formatEuros(cents) -> "875 €" (the Summary; cents already rounded to whole euros)
//   calc.deadline(year, month) -> "YYYY-MM-DD"
//   calc.status(person, kind, year, month, index, today, missing)
//       -> "submitted"|"versions"|"missing"|"unread"|"no_expenses"|"not_due"|"untracked"
//       index: folder.index(); today: "YYYY-MM-DD" or a Date (its local day); missing: folder.scan().missing
//   calc.year(person, index, year, month) -> the tables of one person and year; month is the chosen one
//       plafond, presented: {category: [12]}; opening: {category}; totals: the twelve months by category
//       deviation: {category: [12]}, accumulated (with opening) when negative, else 0; null after `month`
//       accPlafond, accPresented: [12], without Phone; summary.current / .end: rounded to whole euros
//   calc.plafondTotals(year()) -> {category: balance + the twelve months}   the "Plafond <year>" row
//   calc.yearRows(year()) -> [{key, label, plafond, presented, deviation}]   the whole year by category
//   calc.distribute(cents, from) -> [12]   a yearly amount in equal parts from month `from` to December,
//       which takes the cents left over; the months before are zero
//       detail: [{month, category, cents, source, note, excluded}]  excluded = a project row, not counted
// Person: {id, name, email, since: "YYYY-MM", noExpenses: ["YYYY-MM"],
//          years: {"2026": {opening: {category: cents}, plafond: {category: [12]},
//                           manual: [{id, month, category, cents, note}]}}}
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    (root.PlafondControl = root.PlafondControl || {}).calc = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var CATEGORIES = [
    { key: "perdiem", label: "Per Diem" }, { key: "expenses", label: "Expenses" }, { key: "bonus", label: "Bonus" },
    { key: "kms", label: "Km's" }, { key: "fuel", label: "Fuel" }, { key: "phone", label: "Phone" }];
  var KEYS = CATEGORIES.map(function (c) { return c.key; });
  var ACCUMULATED = KEYS.filter(function (k) { return k !== "phone"; }); // as in the Excel (spec §4.1)
  var AMOUNT = /^(-?)(\d+)(?:[.,](\d{1,2}))?$/;
  var BNS = /bns/i;
  var DAY = 24 * 60 * 60 * 1000;
  // National holidays with a fixed date, "month-day". Good Friday and Corpus Christi move with Easter.
  var FIXED = ["1-1", "4-25", "5-1", "6-10", "8-15", "10-5", "11-1", "12-1", "12-8", "12-25"];

  // No thousands separator: "1.000" could mean one thousand or one.
  function parseAmount(text) {
    var m = typeof text === "string" ? AMOUNT.exec(text.trim()) : null;
    if (!m) return null;
    var cents = Number(m[2]) * 100 + Number(((m[3] || "") + "00").slice(0, 2));
    if (!Number.isSafeInteger(cents)) return null;
    return m[1] && cents ? -cents : cents;
  }

  function two(n) { return (n < 10 ? "0" : "") + n; }

  function formatAmount(cents) {
    var abs = Math.abs(cents);
    return (cents < 0 ? "-" : "") + Math.floor(abs / 100) + "," + two(abs % 100) + " €";
  }

  function formatEuros(cents) { return formatAmount(cents).replace(",00", ""); }

  // Easter Sunday (Gregorian computus), as a UTC time.
  function easter(year) {
    var a = year % 19, b = Math.floor(year / 100), c = year % 100;
    var h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    var l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
    var n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
    return Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1);
  }

  function isWorkingDay(time) {
    var date = new Date(time), year = date.getUTCFullYear(), sunday = easter(year);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) return false;
    if (time === sunday - 2 * DAY || time === sunday + 60 * DAY) return false;
    return FIXED.indexOf((date.getUTCMonth() + 1) + "-" + date.getUTCDate()) < 0;
  }

  // The last working day before the 15th of the month.
  function deadline(year, month) {
    var time = Date.UTC(year, month - 1, 14);
    while (!isWorkingDay(time)) time -= DAY;
    return new Date(time).toISOString().slice(0, 10);
  }

  function status(person, kind, year, month, index, today, missing) {
    var found = index.get(person.id, kind, year, month);
    if (found) {
      if (!found.report.ok) return "unread";
      return found.others.length ? "versions" : "submitted";
    }
    var key = year + "-" + two(month);
    if ((person.since && key < person.since) || (missing || []).indexOf(kind) >= 0) return "untracked";
    if (kind === "expenses" && (person.noExpenses || []).indexOf(key) >= 0) return "no_expenses";
    var day = typeof today === "string" ? today
      : today.getFullYear() + "-" + two(today.getMonth() + 1) + "-" + two(today.getDate());
    return day < deadline(year, month) ? "not_due" : "missing"; // missing from the deadline day on
  }

  function byCategory(make) {
    var out = {};
    KEYS.forEach(function (k) { out[k] = make(k); });
    return out;
  }

  function twelve(make) {
    var out = [];
    for (var i = 0; i < 12; i++) out.push(make(i));
    return out;
  }

  function add(list) { return list.reduce(function (a, b) { return a + b; }, 0); }

  function running(start, values) {
    var total = start;
    return values.map(function (v) { return (total += v); });
  }

  // The money of one report row by category (spec §4).
  function partsOf(kind, row) {
    var c = row.cents;
    if (kind === "expenses") return [["expenses", c.amount]];
    if (BNS.test(row.goal)) return [["bonus", c.km + c.perdiem]];
    return [["kms", c.km], ["perdiem", c.perdiem]];
  }

  // Every value of the year with where it came from: report rows, then manual entries.
  function detailOf(person, data, index, year) {
    var detail = [];
    function put(month, category, cents, source, note, excluded) {
      if (cents) detail.push({ month: month, category: category, cents: cents, source: source, note: note,
        excluded: excluded });
    }
    twelve(function (i) {
      ["perdiem", "expenses"].forEach(function (kind) {
        var found = index.get(person.id, kind, year, i + 1);
        if (!found || !found.report.ok) return;
        found.report.rows.forEach(function (row) {
          var note = [row.date, row.goal, row.text].filter(Boolean).join(" · ");
          partsOf(kind, row).forEach(function (part) {
            put(i + 1, part[0], part[1], found.file.name, note, row.project);
          });
        });
      });
    });
    (data.manual || []).forEach(function (m) {
      put(m.month, m.category, m.cents, "Manual entry", m.note || "", false);
    });
    return detail;
  }

  // Half a euro goes away from zero, as Excel rounds.
  function euros(cents) { return Math.sign(cents) * Math.round(Math.abs(cents) / 100) * 100 || 0; }

  function yearTables(person, index, year, month) {
    var data = (person.years || {})[String(year)] || {};
    var opening = byCategory(function (k) { return (data.opening || {})[k] || 0; });
    var plafond = byCategory(function (k) {
      var values = (data.plafond || {})[k] || [];
      return twelve(function (i) { return values[i] || 0; });
    });
    var presented = byCategory(function () { return twelve(function () { return 0; }); });
    var detail = detailOf(person, data, index, year);
    detail.forEach(function (d) {
      if (!d.excluded && presented[d.category]) presented[d.category][d.month - 1] += d.cents;
    });

    var deviation = byCategory(function (k) {
      var allowed = running(opening[k], plafond[k]), used = running(0, presented[k]);
      return twelve(function (i) { return i < month ? Math.min(0, allowed[i] - used[i]) : null; });
    });
    var sumOf = function (table) {
      return twelve(function (i) { return add(ACCUMULATED.map(function (k) { return table[k][i]; })); });
    };
    var accPlafond = running(add(ACCUMULATED.map(function (k) { return opening[k]; })), sumOf(plafond));
    var accPresented = running(0, sumOf(presented));
    var summaryAt = function (i) {
      var allowed = euros(accPlafond[i]), used = euros(accPresented[i]);
      return { plafond: allowed, presented: used, deviation: allowed - used };
    };

    return {
      plafond: plafond, opening: opening, presented: presented, deviation: deviation,
      accPlafond: accPlafond, accPresented: accPresented,
      totals: {
        plafond: byCategory(function (k) { return add(plafond[k]); }),
        presented: byCategory(function (k) { return add(presented[k]); }) },
      summary: { current: summaryAt(month - 1), end: summaryAt(11) },
      detail: detail };
  }

  // The year's plafond by category: the previous year's balance and the twelve months.
  function plafondTotals(tables) {
    return byCategory(function (k) { return tables.opening[k] + tables.totals.plafond[k]; });
  }

  function yearRows(tables) {
    var totals = plafondTotals(tables);
    return CATEGORIES.map(function (c) {
      var presented = tables.totals.presented[c.key];
      return { key: c.key, label: c.label, plafond: totals[c.key], presented: presented,
        deviation: totals[c.key] - presented };
    });
  }

  function distribute(cents, from) {
    var count = 13 - from, part = Math.trunc(cents / count) || 0;
    return twelve(function (i) {
      if (i < from - 1) return 0;
      return i < 11 ? part : cents - part * (count - 1);
    });
  }

  return { yearRows: yearRows, distribute: distribute, plafondTotals: plafondTotals, CATEGORIES: CATEGORIES, parseAmount: parseAmount, formatAmount: formatAmount, formatEuros: formatEuros,
    deadline: deadline,
    status: status, year: yearTables };
});
