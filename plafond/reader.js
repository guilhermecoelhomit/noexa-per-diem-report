// Reads a Per Diem or Expenses Report PDF made by this automation (local app or web edition):
// text items with their positions -> rows with the money of each one, or why it was not read.
// A report is accepted only when what was read agrees, to the cent, with its printed totals.
//   reader.parse(pages) -> Report          pages: [[{s, x, y, w}]] per page, PDF coordinates
//   reader.read(pdfjsLib, bytes) -> Promise<Report>   never rejects
// The caller sets pdfjsLib.GlobalWorkerOptions.workerSrc to vendor/pdf.worker.min.mjs.
// Report: {ok: true, kind: "perdiem"|"expenses", year, month (1-12),
//          rows: [{n, date, text, goal, project, cents: {km, perdiem, amount}}]}
//   reader.reasons                       {reason: the words shown for it}
//      or {ok: false, reason: "not_a_report"|"unreadable"|"inconsistent", kind?, year?, month?}
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    (root.PlafondControl = root.PlafondControl || {}).reader = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
    "October", "November", "December"];
  var TITLE_DATE = new RegExp("(" + MONTHS.join("|") + ") (\\d{4})");
  var KINDS = { "Per Diem": "perdiem", "Expenses": "expenses" };
  var MONEY_COLUMNS = ["Amount (Per diem)", "Total Amount", "Nº Km", "Unit €", "Total €", "Amount"]; // right-aligned
  var MONEY = /^(\d+),(\d\d)(?:\s*€)?$/;
  var SUMMARY = /^Total (debited to Projects|NOT debited to Projects|receivable EUR\.)\s*(\d+,\d\d(?:\s*€)?)$/;
  var SAME_LINE = 2.5, TOUCHING = 1, ALIGNED = 3;

  function cents(s) {
    var m = MONEY.exec(s || "");
    return m ? Number(m[1]) * 100 + Number(m[2]) : null;
  }

  // Items -> lines from top to bottom, each a list of cells {s, x, e} from left to right
  // (pieces that touch are one cell: pdf.js splits "Specific" at the "fi" ligature).
  function linesOf(items) {
    var lines = [];
    items.filter(function (i) { return i.s.trim(); })
      .sort(function (a, b) { return b.y - a.y; })
      .forEach(function (i) {
        var line = lines[lines.length - 1];
        if (!line || line.y - i.y >= SAME_LINE) lines.push(line = { y: i.y, items: [] });
        line.items.push({ s: i.s, x: i.x, e: i.x + i.w });
      });
    return lines.map(function (line) {
      var cells = [];
      line.items.sort(function (a, b) { return a.x - b.x; }).forEach(function (i) {
        var last = cells[cells.length - 1];
        if (last && i.x - last.e < TOUCHING) { last.s += i.s; last.e = i.e; } else cells.push(i);
      });
      return cells;
    });
  }

  // {column name: cell text}. Money belongs to a column by its right edge, text by its left edge;
  // a piece that matches no column continues the cell before it.
  function byColumn(cells, header) {
    var out = {}, last = null;
    cells.forEach(function (c) {
      var money = cents(c.s) !== null;
      var col = header.filter(function (h) {
        var right = MONEY_COLUMNS.indexOf(h.s) >= 0;
        return right ? money && Math.abs(h.e - c.e) <= ALIGNED : Math.abs(h.x - c.x) <= ALIGNED;
      })[0];
      if (col) out[last = col.s] = c.s;
      else if (last) out[last] += " " + c.s;
    });
    return out;
  }

  function has(cells, s) { return cells.some(function (c) { return c.s === s; }); }

  // null when the row is not one the report could have printed.
  function rowOf(kind, cell) {
    var spec = cell["Specific Project?"];
    if (spec !== "Yes" && spec !== "No") return null;
    var money = { km: 0, perdiem: 0, amount: 0 };
    if (kind === "perdiem") {
      if (!cell["Trip Business Goal"]) return null; // the report always prints one
      // Total € = Nº Km × Unit €, rounded half up to the cent (both have 2 decimals).
      var expected = Math.floor(((cents(cell["Nº Km"]) || 0) * (cents(cell["Unit €"]) || 0) + 50) / 100);
      money.km = cents(cell["Total €"]) || 0;
      money.perdiem = cents(cell["Total Amount"]) || 0;
      if (money.km !== expected) return null;
    } else {
      money.amount = cents(cell["Amount"]);
      if (money.amount === null) return null;
    }
    return { n: Number(cell["Nº"]), date: cell["Date"] || "",
      text: cell[kind === "perdiem" ? "Location(s)" : "Description"] || "",
      goal: cell["Trip Business Goal"] || "", project: spec === "Yes", cents: money };
  }

  function parse(pages) {
    var first = pages.length ? linesOf(pages[0]) : [];
    var text = function (cells) { return cells ? cells.map(function (c) { return c.s; }).join(" ") : ""; };
    var title = /^(Per Diem|Expenses) Report\b/.exec(text(first[0]));
    var when = TITLE_DATE.exec(text(first[0]) + " " + text(first[1]));
    if (!title || !when) return { ok: false, reason: "not_a_report" };
    var kind = KINDS[title[1]], year = Number(when[2]), month = MONTHS.indexOf(when[1]) + 1;

    var rows = [], km = 0, valid = true, table = null, summary = {};
    pages.some(function (items) {
      var header = null; // repeated on every page that has rows
      return linesOf(items).some(function (cells) {
        if (has(cells, "Nº") && has(cells, "Date")) { header = cells; return false; }
        if (table) {
          var m = SUMMARY.exec(text(cells));
          if (m) summary[m[1]] = cents(m[2]);
          return !!m && m[1] === "receivable EUR."; // the end: proof pages are never read
        }
        if (!header) return false;
        if (cells[0].s === "Totals" || cells[0].s === "Total expenses") {
          table = byColumn(cells, header);
        } else if (/^\d+$/.test(cells[0].s) && Math.abs(cells[0].x - header[0].x) <= ALIGNED) {
          var cell = byColumn(cells, header), row = rowOf(kind, cell);
          km += cents(cell["Nº Km"]) || 0;
          if (row) rows.push(row); else valid = false;
        }
        return false;
      });
    });

    var sum = function (filter, field) {
      return rows.filter(filter).reduce(function (a, r) {
        return a + (field ? r.cents[field] : r.cents.km + r.cents.perdiem + r.cents.amount);
      }, 0);
    };
    var all = function () { return true; };
    valid = valid && !!table &&
      sum(function (r) { return r.project; }) === summary["debited to Projects"] &&
      sum(function (r) { return !r.project; }) === summary["NOT debited to Projects"] &&
      sum(all) === summary["receivable EUR."];
    if (valid && kind === "perdiem") {
      // The Totals row: km (hundredths, like cents) and euros each on their own.
      valid = km === (cents(table["Nº Km"]) || 0) &&
        sum(all, "km") === (cents(table["Total €"]) || 0) &&
        sum(all, "perdiem") === (cents(table["Total Amount"]) || 0);
    } else if (valid) {
      valid = sum(all, "amount") === cents(table["Amount"]); // the "Total expenses" row
    }
    if (!valid) return { ok: false, reason: "inconsistent", kind: kind, year: year, month: month };
    return { ok: true, kind: kind, year: year, month: month, rows: rows };
  }

  async function read(pdfjsLib, bytes) {
    var task = null;
    try {
      // A copy: pdf.js takes over the buffer it is given.
      if (!bytes || !bytes.length) throw new Error("No bytes.");
      task = pdfjsLib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 });
      var doc = await task.promise;
      var pages = [];
      for (var p = 1; p <= doc.numPages; p++) {
        var content = await (await doc.getPage(p)).getTextContent();
        pages.push(content.items.filter(function (i) { return typeof i.str === "string"; }).map(function (i) {
          return { s: i.str, x: i.transform[4], y: i.transform[5], w: i.width };
        }));
      }
      return parse(pages);
    } catch (e) {
      return { ok: false, reason: "unreadable" };
    } finally {
      if (task) await task.destroy().catch(function () {});
    }
  }

  // why a report was not read, as shown on the screens
  var reasons = { not_a_report: "not an app report", unreadable: "file could not be read",
    inconsistent: "totals do not match" };

  return { parse: parse, read: read, reasons: reasons };
});
