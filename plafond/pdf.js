// The Plafond Control PDF of one person and year (spec §6): A4 landscape, page 1 the year by category and
// the Summary, page 2 the Plafond table and under it Real Presented (red as on screen), with the six categories
// in the same columns; no file or entry detail.
//   pdf.build(PDFLib, fontkit, {person, year, month, result}) -> Promise<string /* base64 */>
//       result: calc.year(person, index, year, month), the same one the screen shows
//   pdf.fileName(person, year, month) -> "<Stem>_PlafondControl_<Mmm><AA>.pdf"
// Fonts and text: engine/pdf_draw.js (a missing glyph is drawn as "?"). A text that does not fit its
// cell is made smaller, never put on a second line.
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../engine/pdf_draw.js"), require("../engine/assets.js"),
      require("../engine/filenames.js"), require("./calc.js"));
  } else {
    var engine = root.PerDiemEngine, space = (root.PlafondControl = root.PlafondControl || {});
    space.pdf = factory(engine.pdfDraw, engine.assets, engine.filenames, space.calc);
  }
})(typeof self !== "undefined" ? self : this, function (pdfDraw, assets, filenames, calc) {
  "use strict";
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
    "October", "November", "December"];
  var PAGE_W = 841.92, PAGE_H = 594.96, X0 = 36, W = PAGE_W - 2 * X0, TOP = 30; // pt
  var SIZE = 9, ROW = 16, PAD = 3, LOGO_H = 34;
  var PURPLE = [0x8c, 0x25, 0x85], GREY = [0x65, 0x7d, 0x7f], LINE = [0xdd, 0xdd, 0xdd], BLACK = [0, 0, 0];
  var RED = [0xd1, 0x15, 0x07], GREEN = [0x1a, 0x7f, 0x37]; // as .negative, .over and .positive in plafond.css

  function fileName(person, year, month) {
    var yy = ("0" + (year % 100)).slice(-2);
    return filenames.stem(person.name) + "_PlafondControl_" + MONTHS[month - 1] + yy + ".pdf";
  }

  // The tables as rows of cells; a cell is a string, or {text, color}.
  function money(cents, color) {
    var text = calc.formatAmount(cents);
    return color ? { text: text, color: color } : text;
  }
  // of a deviation, as on screen
  function tone(cents) { return cents > 0 ? GREEN : cents < 0 ? RED : null; }

  function yearRows(result) {
    return [["Category", "Plafond", "Presented", "Deviation"]].concat(calc.yearRows(result).map(function (l) {
      return [l.label, money(l.plafond), money(l.presented), money(l.deviation, tone(l.deviation))];
    }));
  }

  function plafondRows(result, year) {
    var keys = calc.CATEGORIES.map(function (c) { return c.key; });
    var line = function (title, values) {
      return [title].concat(keys.map(function (k) { return calc.formatAmount(values(k)); }));
    };
    var rows = [["Month"].concat(calc.CATEGORIES.map(function (c) { return c.label; })),
      line("Balance " + (year - 1), function (k) { return result.opening[k]; })];
    MONTHS.forEach(function (name, i) {
      rows.push(line(name, function (k) { return result.plafond[k][i]; }));
    });
    var totals = calc.plafondTotals(result);
    rows.push(line("Plafond " + year, function (k) { return totals[k]; }));
    return rows;
  }

  function presentedRows(result, year, month) {
    var rows = [["Month"].concat(calc.CATEGORIES.map(function (c) { return c.label; }), "Accumulated (excl. Phone)")];
    MONTHS.forEach(function (name, i) {
      var row = [name].concat(calc.CATEGORIES.map(function (c) {
        return money(result.presented[c.key][i], result.deviation[c.key][i] < 0 ? RED : null);
      }));
      var left = i < month ? result.accPlafond[i] - result.accPresented[i] : 0;
      rows.push(row.concat(money(result.accPresented[i], tone(left))));
    });
    var total = ["Total " + year].concat(calc.CATEGORIES.map(function (c) {
      return calc.formatAmount(result.totals.presented[c.key]);
    }));
    rows.push(total.concat(calc.formatAmount(result.accPresented[11])));
    return rows;
  }

  function summaryRows(result) {
    var line = function (title, s) {
      return [title].concat([s.plafond, s.presented, s.deviation].map(function (cents, column) {
        var text = calc.formatEuros(cents), color = column === 2 ? tone(cents) : cents < 0 ? RED : null;
        return color ? { text: text, color: color } : text;
      }));
    };
    return [["", "Plafond", "Presented", "Deviation"], line("Current month", result.summary.current),
      line("End of year", result.summary.end)];
  }

  async function build(PDFLib, fontkit, input) {
    if (!PDFLib || !fontkit) throw new Error("pdf-lib and fontkit must be loaded before pdf.js is used.");
    var person = input.person, year = input.year, result = input.result;
    var doc = await PDFLib.PDFDocument.create();
    var draw = await pdfDraw.setup(PDFLib, fontkit, doc);
    var logo = await doc.embedPng(pdfDraw.fromBase64(assets.logoPng));
    var ops;

    // align: "left" or "right" of the space [x, x + width]; y is the baseline
    function text(value, x, y, width, more) {
      var o = more || {}, s = draw.clean(value), size = o.size || SIZE;
      if (!s) return;
      var w = draw.measure(s, o.bold, size);
      if (w > width) { size *= width / w; w = width; }
      ops.push({ t: "text", text: s, x: o.right ? x + width - w : x, y: y, size: size, bold: !!o.bold,
        color: o.color || BLACK });
    }
    function rule(x, y, width, color) { ops.push({ t: "rect", x: x, y: y, w: width, h: 0.75, color: color }); }

    function header() {
      var logoW = LOGO_H * logo.width / logo.height, right = X0 + logoW + 20, room = X0 + W - right;
      ops.push({ t: "image", name: "logo", x: X0, y: TOP, w: logoW, h: LOGO_H });
      text("Plafond Control " + year, right, TOP + 23, room, { size: 17, bold: true, color: PURPLE, right: true });
      rule(X0, TOP + LOGO_H + 6, W, PURPLE);
      var y = TOP + LOGO_H + 22;
      [["Name:", person.name], ["Email:", person.email], ["Month:", LONG_MONTHS[input.month - 1] + " " + year]]
        .forEach(function (line) {
          text(line[0], X0, y, 44, { size: 10, bold: true, color: GREY });
          text(line[1] || "", X0 + 46, y, W - 46, { size: 10 });
          y += 14;
        });
      return y;
    }

    // A title and the rows under it; widths in pt, the first column to the left and the rest to the right.
    // The first row is the head; boldLast marks a totals row. tight: the lower rows and smaller text of the two
    // tables that share a page. Returns where the table ends.
    function table(title, rows, widths, y, boldLast, tight) {
      var height = tight ? 13 : ROW, size = tight ? 8.5 : SIZE;
      text(title, X0, y + 10, W, { size: 11, bold: true, color: PURPLE });
      y += tight ? 14 : 16;
      rows.forEach(function (row, i) {
        var bold = i === 0 || (boldLast && i === rows.length - 1), x = X0;
        row.forEach(function (cell, column) {
          var value = typeof cell === "string" ? cell : cell.text;
          text(value, x + PAD, y + height - 4, widths[column] - 2 * PAD,
            { size: size, bold: bold, right: column > 0, color: i === 0 ? GREY : cell.color });
          x += widths[column];
        });
        rule(X0, y + height - 0.75, x - X0, i === 0 ? PURPLE : LINE);
        y += height;
      });
      return y;
    }

    function page(draws) {
      ops = [];
      draws(header());
      draw.paint(doc.addPage([PAGE_W, PAGE_H]), ops, { logo: logo });
    }

    var categories = calc.CATEGORIES.length;
    page(function (y) {
      y = table("Year " + year + " by category", yearRows(result), [150, 110, 110, 110], y + 4, false);
      table("Summary", summaryRows(result), [150, 110, 110, 110], y + 22, false);
    });
    page(function (y) {
      // the same widths for the month and the six categories, so that the two tables compare by eye
      var first = 70, last = 110;
      var six = [first].concat(Array(categories).fill((W - first - last) / categories));
      y = table("Plafond", plafondRows(result, year), six, y - 4, true, true);
      y = table("Real Presented", presentedRows(result, year, input.month), six.concat(last), y + 8, true, true);
      text("Red: what was presented in the category since January is above its plafond so far (balance " +
        "included), up to " + LONG_MONTHS[input.month - 1] + ". Accumulated: green within the plafond, red above it.", X0, y + 12, W, { size: 8.5, color: GREY });
    });

    doc.setTitle("Plafond Control " + year + " - " + draw.clean(person.name));
    doc.setCreator("Plafond Control");
    doc.setProducer("pdf-lib");
    return doc.saveAsBase64();
  }

  return { build: build, fileName: fileName };
});
