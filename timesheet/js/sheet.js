// The timesheet itself, with no screen: rows of a month, suggestions, totals, names and the email.
// Hours are counted in whole half hours, never in floats.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./calendar.js"));
  else (root.Timesheet = root.Timesheet || {}).sheet = factory(root.Timesheet.calendar);
})(typeof self !== "undefined" ? self : this, function (calendar) {
  "use strict";
  var ACTIVITY = "Prestação de serviços ao cliente";
  var FINANCE = "finance@noexa.pt";
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
    "October", "November", "December"];
  var HEADER = [["customer", "Customer"], ["project", "Project"], ["consultant", "Consultant"],
    ["representative", "Representative"], ["position", "Position"], ["manager", "NoeXa Representative"]];

  function create(year, month) {
    var rows = calendar.month(year, month).map(function (d) {
      return { day: d.day, date: d.date, weekday: d.weekday, kind: d.kind,
        hours: d.kind === "work" ? "" : "0", activity: "" };
    });
    return { year: year, month: month, rows: rows };
  }

  function suggestion(row) {
    return row.kind === "work" ? { hours: "8", activity: ACTIVITY } : { hours: "0", activity: "" };
  }

  // -> number of half hours, or null
  function parseHours(text) {
    var m = /^(\d{1,2})(?:[.,]([05]))?$/.exec(String(text).trim());
    if (!m) return null;
    var halves = Number(m[1]) * 2 + (m[2] === "5" ? 1 : 0);
    return halves <= 48 ? halves : null;
  }

  function hoursText(halves) { return Math.floor(halves / 2) + (halves % 2 ? ".5" : ""); }

  function fill(sheet) {
    var first = sheet.rows.filter(function (r) { return r.kind === "work"; })[0];
    var halves = first && parseHours(first.hours);
    var hours = halves === null || halves === undefined ? "8" : hoursText(halves);
    sheet.rows.forEach(function (row) {
      var work = row.kind === "work";
      if (String(row.hours).trim() === "") row.hours = work ? hours : "0";
      if (work && !row.activity.trim()) row.activity = ACTIVITY;
    });
    return sheet;
  }

  function total(sheet) {
    return hoursText(sheet.rows.reduce(function (sum, row) { return sum + (parseHours(row.hours) || 0); }, 0));
  }

  function issues(header, sheet) {
    var out = HEADER.filter(function (h) { return !String(header[h[0]] || "").trim(); })
      .map(function (h) { return h[1] + " is missing."; });
    var bad = sheet.rows.filter(function (row) {
      if (String(row.hours).trim() === "") return row.kind === "work";
      return parseHours(row.hours) === null;
    });
    if (bad.length) out.push("Hours missing or invalid on day " + bad.map(function (r) { return r.day; }).join(", ") + ".");
    // from one hour (two halves) a day says what was done; a day off needs no words
    var silent = sheet.rows.filter(function (row) { return parseHours(row.hours) >= 2 && !row.activity.trim(); });
    if (silent.length) out.push("Activities description is missing on day " + silent.map(function (r) { return r.day; }).join(", ") + ".");
    return out;
  }

  function data(header, sheet) {
    var out = { v: 1, year: sheet.year, month: sheet.month };
    HEADER.forEach(function (h) { out[h[0]] = String(header[h[0]] || "").trim(); });
    out.date = calendar.lastBusinessDay(sheet.year, sheet.month);
    out.total = total(sheet);
    if (header.correction) out.correction = true;
    out.rows = sheet.rows.map(function (r) {
      return { day: r.day, date: r.date, weekday: r.weekday, kind: r.kind,
        hours: hoursText(parseHours(r.hours) || 0), activity: r.activity.trim() };
    });
    return out;
  }

  function fileName(consultant, year, month, correction) {
    var name = String(consultant).replace(/[\\\/:*?"<>|\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim();
    return "Timesheet - " + name.slice(0, 80) + " - " + year + "-" + ("0" + month).slice(-2) + (correction ? " - Correction" : "") + ".pdf";
  }

  function email(consultant, year, month) {
    return { to: FINANCE,
      subject: "Timesheet aprovada - " + consultant + " - " + MONTHS[month - 1] + " " + year,
      body: "Viva Gonçalo,\nEspero que te encontres bem.\n\nEm anexo, segue a timesheet aprovada do " +
        consultant + ".\nAlguma dúvida ou questão, estou ao dispor." };
  }

  return { create: create, suggestion: suggestion, fill: fill, parseHours: parseHours, total: total,
    issues: issues, data: data, fileName: fileName, email: email, MONTHS: MONTHS, ACTIVITY: ACTIVITY };
});
