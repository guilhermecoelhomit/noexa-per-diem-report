// The timesheet PDF (one A4 page) and its approval.
//   layout(data, measure) -> drawing ops; build(PDFLib, fontkit, data) -> bytes
//   read(PDFLib, bytes) -> {data, approved}; approve(PDFLib, bytes, signaturePng) -> bytes
// The data of the sheet travels in the document's Subject, so approval never parses the drawing.
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./sheet.js"), require("../../engine/pdf_draw.js"), require("../../engine/assets.js"));
  } else {
    (root.Timesheet = root.Timesheet || {}).pdf = factory(root.Timesheet.sheet, root.PerDiemEngine.pdfDraw, root.PerDiemEngine.assets);
  }
})(typeof self !== "undefined" ? self : this, function (sheet, pdfDraw, assets) {
  "use strict";
  var PAGE_W = 595.28, PAGE_H = 841.89, X0 = 40, W = 515;
  var PURPLE = [140, 37, 133], INK = [31, 31, 36], GREY = [107, 107, 118], LINE = [214, 210, 220];
  var OFF = [236, 228, 240], HEAD = [246, 233, 245];
  var SIGNATURE_BOX = { x: 397, y: 174, w: 158, h: 44 }; // from the top left, like the ops
  var LOGO = { x: X0, y: 28, w: 100, h: 38 };
  var MARK = "approved", NOT_OURS = "Not a NoeXa timesheet.";
  var TABLE_Y = 232, ROW = 17, COLUMNS = [["Days", 38], ["Week Day", 82], ["Hours Worked", 72], ["Activities description", 323]];

  function dmy(iso) { return iso.slice(8) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4); }

  function layout(data, measure) {
    var ops = [];
    function rect(x, y, w, h, color) { ops.push({ t: "rect", x: x, y: y, w: w, h: h, color: color }); }
    // never wider than its room: smaller first, then cut with an ellipsis; y is the baseline
    function text(value, x, y, width, more) {
      var o = more || {}, s = String(value), size = o.size || 9.5;
      if (!s) return;
      var w = measure(s, !!o.bold, size);
      if (w > width) { size = Math.max(6, size * width / w); w = measure(s, !!o.bold, size); }
      while (w > width && s.length > 1) { s = s.slice(0, -2) + "…"; w = measure(s, !!o.bold, size); }
      var left = o.center ? x + (width - w) / 2 : x;
      ops.push({ t: "text", text: s, x: left, y: y, size: size, bold: !!o.bold, color: o.color || INK });
    }

    ops.push({ t: "image", name: "logo", x: LOGO.x, y: LOGO.y, w: LOGO.w, h: LOGO.h });
    text("TIMESHEET APPROVAL REQUEST [" + sheet.MONTHS[data.month - 1] + " / " + data.year + "]" + (data.correction ? " - CORRECTION" : ""),
      X0, 90, W, { size: 14, bold: true, color: PURPLE, center: true });
    rect(X0, 98, W, 1, PURPLE);

    text("Identification", X0, 118, 250, { size: 11, bold: true, color: PURPLE });
    text("Approval", 320, 118, 235, { size: 11, bold: true, color: PURPLE });
    var days = data.rows.length;
    [["Customer:", data.customer], ["Project:", data.project], ["Consultant:", data.consultant],
      ["Period:", "01/" + ("0" + data.month).slice(-2) + "/" + data.year + " - " + days + "/" +
        ("0" + data.month).slice(-2) + "/" + data.year],
      ["Total Hours Worked:", data.total]].forEach(function (line, i) {
      var y = 136 + i * 15;
      text(line[0], X0, y, 98, { bold: true });
      text(line[1], X0 + 102, y, 168);
    });
    [["Representative:", data.representative], ["Position:", data.position], ["Date:", dmy(data.date)]]
      .forEach(function (line, i) {
        var y = 136 + i * 15;
        text(line[0], 320, y, 75, { bold: true });
        text(line[1], 397, y, 158);
      });
    var box = SIGNATURE_BOX;
    text("Signature:", 320, box.y + 14, 75, { bold: true });
    rect(box.x, box.y + box.h, box.w, 0.75, GREY);

    var y = TABLE_Y;
    rect(X0, y, W, ROW, HEAD);
    var x = X0;
    COLUMNS.forEach(function (c) { text(c[0], x + 5, y + 12, c[1] - 10, { size: 9, bold: true, color: PURPLE }); x += c[1]; });
    rect(X0, y + ROW - 0.75, W, 0.75, PURPLE);
    y += ROW;
    data.rows.forEach(function (row) {
      if (row.kind !== "work") rect(X0, y, W, ROW, OFF);
      var left = X0;
      [String(row.day), row.weekday + " " + dmy(row.date).slice(0, 5), row.hours, row.activity].forEach(function (value, i) {
        text(value, left + 5, y + 12, COLUMNS[i][1] - 10, { size: 9 });
        left += COLUMNS[i][1];
      });
      rect(X0, y + ROW - 0.5, W, 0.5, LINE);
      y += ROW;
    });
    return ops;
  }

  async function build(PDFLib, fontkit, data) {
    var doc = await PDFLib.PDFDocument.create();
    var draw = await pdfDraw.setup(PDFLib, fontkit, doc);
    var logo = await doc.embedPng(pdfDraw.fromBase64(assets.logoPng));
    // what the font cannot draw is replaced before measuring
    var clean = JSON.parse(JSON.stringify(data));
    ["customer", "project", "consultant", "representative", "position"].forEach(function (k) { clean[k] = draw.clean(clean[k]); });
    clean.rows.forEach(function (row) { row.activity = draw.clean(row.activity); });
    var ops = layout(clean, draw.measure);
    draw.paint(doc.addPage([PAGE_W, PAGE_H]), ops, { logo: logo });
    doc.setTitle("Timesheet " + sheet.MONTHS[data.month - 1] + " " + data.year + " - " + clean.consultant);
    doc.setSubject(JSON.stringify(data));
    doc.setCreator("NoeXa Timesheet Report");
    doc.setProducer("pdf-lib");
    return doc.save();
  }

  // the file comes from somebody else: take only what has the expected shape
  function valid(d) {
    var text = function (v) { return typeof v === "string" && v.length <= 300; };
    return !!d && d.v === 1 && Number.isInteger(d.year) && d.year > 2000 && d.year < 2200 &&
      Number.isInteger(d.month) && d.month >= 1 && d.month <= 12 &&
      ["customer", "project", "consultant", "representative", "position", "manager", "date", "total"]
        .every(function (k) { return text(d[k]); }) &&
      Array.isArray(d.rows) && d.rows.length >= 28 && d.rows.length <= 31;
  }

  async function open(PDFLib, bytes) {
    try {
      var doc = await PDFLib.PDFDocument.load(bytes.slice(), { updateMetadata: false });
      var data = JSON.parse(doc.getSubject());
      if (valid(data) && doc.getPageCount() === 1) return { doc: doc, data: data, approved: doc.getKeywords() === MARK };
    } catch (e) { /* not a PDF, or not ours */ }
    throw new Error(NOT_OURS);
  }

  async function read(PDFLib, bytes) {
    var found = await open(PDFLib, bytes);
    return { data: found.data, approved: found.approved };
  }

  async function approve(PDFLib, bytes, signaturePng) {
    var found = await open(PDFLib, bytes);
    if (found.approved) throw new Error("Already approved.");
    var image = await found.doc.embedPng(signaturePng), box = SIGNATURE_BOX;
    var scale = Math.min(box.w / image.width, (box.h - 2) / image.height);
    var page = found.doc.getPage(0);
    page.drawImage(image, { x: box.x, y: page.getHeight() - box.y - box.h + 2,
      width: image.width * scale, height: image.height * scale });
    found.doc.setKeywords([MARK]);
    return found.doc.save();
  }

  return { layout: layout, build: build, read: read, approve: approve, SIGNATURE_BOX: SIGNATURE_BOX };
});
