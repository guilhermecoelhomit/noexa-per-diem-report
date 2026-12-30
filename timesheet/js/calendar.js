// Days of a month with the Portuguese national holidays.
//   month(year, month) -> [{day, date: "AAAA-MM-DD", weekday, kind: "work" | "weekend" | "holiday"}]
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else (root.Timesheet = root.Timesheet || {}).calendar = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var FIXED = ["01-01", "04-25", "05-01", "06-10", "08-15", "10-05", "11-01", "12-01", "12-08", "12-25"];

  function iso(date) { return date.toISOString().slice(0, 10); }
  function utc(year, month, day) { return new Date(Date.UTC(year, month - 1, day)); }

  // Easter Sunday, anonymous Gregorian algorithm
  function easter(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    var f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    var i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
    return utc(y, Math.floor(n / 31), (n % 31) + 1);
  }

  function holidays(year) {
    var set = new Set(FIXED.map(function (d) { return year + "-" + d; }));
    var sunday = easter(year).getTime(), DAY = 86400000;
    [-2, 0, 60].forEach(function (offset) { set.add(iso(new Date(sunday + offset * DAY))); }); // Good Friday, Easter, Corpus Christi
    return set;
  }

  function month(year, m) {
    var free = holidays(year), count = utc(year, m + 1, 0).getUTCDate(), out = [];
    for (var day = 1; day <= count; day++) {
      var date = utc(year, m, day), week = date.getUTCDay(), text = iso(date);
      out.push({ day: day, date: text, weekday: WEEKDAYS[week],
        kind: free.has(text) ? "holiday" : week === 0 || week === 6 ? "weekend" : "work" });
    }
    return out;
  }

  function lastBusinessDay(year, m) {
    return month(year, m).filter(function (d) { return d.kind === "work"; }).pop().date;
  }

  return { month: month, lastBusinessDay: lastBusinessDay, holidays: holidays };
});
