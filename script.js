(function () {
  "use strict";

  var RAMP = " .'^:;-=+*#%@";          // dark -> light
  var INK = "#eae7de";                 // taken from the page colour on layout
  var FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  var CELL_BUDGET = 9000;             // keeps the whole thing smooth on laptops

  var canvas = document.getElementById("ascii");
  var ctx = canvas.getContext("2d");
  var img = document.getElementById("source");
  var stage = canvas.parentNode;

  var off = document.createElement("canvas");
  var offCtx = off.getContext("2d", { willReadFrequently: true });
  var mid = document.createElement("canvas");
  var midCtx = mid.getContext("2d");

  var dpr = 1;
  var boxW = 0, boxH = 0;
  var cols = 0, rows = 0;
  var cellW = 8, cellH = 14;
  var originX = 0, originY = 0;
  var luma = null;
  var atlas = null, atlasCellW = 0, atlasCellH = 0;

  var needsSample = true;
  var pointer = { x: -9999, y: -9999, on: false };
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------------- sizing ---------------- */

  function layout() {
    var rect = stage.getBoundingClientRect();
    boxW = Math.max(1, Math.round(rect.width));
    boxH = Math.max(1, Math.round(rect.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.width = Math.round(boxW * dpr);
    canvas.height = Math.round(boxH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // the characters wear the page's own colour and typeface
    var pageStyle = getComputedStyle(document.body);
    if (pageStyle.color) INK = pageStyle.color;
    if (pageStyle.fontFamily) FONT = pageStyle.fontFamily;

    // a fine grid over the face, while keeping the drawing budget sane
    cellH = Math.max(6, Math.min(16, boxH / 68));
    cellW = cellH * 0.55;
    cols = Math.max(20, Math.floor(boxW / cellW));
    rows = Math.max(16, Math.floor(boxH / cellH));

    // the budget only counts the cells the picture actually covers
    if (img.naturalWidth) {
      var ratio = (img.naturalWidth / img.naturalHeight) * (cellH / cellW);
      var cw = Math.min(cols, rows * ratio);
      var used = cw * (cw / ratio);
      if (used > CELL_BUDGET) {
        var grow = Math.sqrt(used / CELL_BUDGET);
        cellH *= grow;
        cellW *= grow;
        cols = Math.max(20, Math.floor(boxW / cellW));
        rows = Math.max(16, Math.floor(boxH / cellH));
      }
    }

    originX = Math.round((boxW - cols * cellW) / 2);
    originY = Math.round((boxH - rows * cellH) / 2);

    buildAtlas();
    needsSample = true;
  }

  function buildAtlas() {
    atlasCellW = Math.max(1, Math.round(cellW * dpr));
    atlasCellH = Math.max(1, Math.round(cellH * dpr));
    atlas = document.createElement("canvas");
    atlas.width = atlasCellW * RAMP.length;
    atlas.height = atlasCellH;

    var a = atlas.getContext("2d");
    a.fillStyle = INK;
    a.font = "400 " + (atlasCellH * 0.98).toFixed(1) + "px " + FONT;
    a.textAlign = "center";
    a.textBaseline = "middle";

    for (var i = 0; i < RAMP.length; i++) {
      a.fillText(RAMP[i], i * atlasCellW + atlasCellW / 2, atlasCellH * 0.54);
    }
  }

  /* ---------------- photo -> brightness per cell ---------------- */

  function sample() {
    if (!cols || !rows || !img.naturalWidth) return;

    var iw = img.naturalWidth;
    var ih = img.naturalHeight;
    var ratio = (iw / ih) * (cellH / cellW);   // cells across per cell down
    var cw, ch;
    if (cols / rows > ratio) { ch = rows; cw = ch * ratio; }
    else { cw = cols; ch = cw / ratio; }

    var bw = Math.max(1, Math.round(cw * 0.98));
    var bh = Math.max(1, Math.round(ch * 0.98));
    var dx = Math.round((cols - bw) / 2);
    var dy = Math.round((rows - bh) / 2);

    // shrink in two steps so a few bright pixels cannot dominate a cell
    mid.width = cols * 4;
    mid.height = rows * 4;
    midCtx.clearRect(0, 0, mid.width, mid.height);
    midCtx.imageSmoothingEnabled = true;
    midCtx.imageSmoothingQuality = "high";
    midCtx.drawImage(img, dx * 4, dy * 4, bw * 4, bh * 4);

    off.width = cols;
    off.height = rows;
    offCtx.clearRect(0, 0, cols, rows);
    offCtx.imageSmoothingEnabled = true;
    offCtx.imageSmoothingQuality = "high";
    offCtx.drawImage(mid, 0, 0, cols, rows);

    var data = offCtx.getImageData(0, 0, cols, rows).data;
    var total = cols * rows;
    var raw = new Float32Array(total);
    var hist = new Uint32Array(64);
    var i, p, used = 0;

    for (i = 0, p = 0; i < total; i++, p += 4) {
      if (data[p + 3] < 12) { raw[i] = -1; continue; }
      var v = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255;
      raw[i] = v;
      hist[Math.min(63, (v * 63) | 0)]++;
      used++;
    }
    if (!used) return;

    // light-backed photos (a white studio wall) need to be flipped so the
    // subject becomes the ink instead of the background
    var edge = 0, edgeN = 0;
    for (var y = 0; y < rows; y++) {
      for (var x = 0; x < cols; x++) {
        if (x > 1 && x < cols - 2 && y > 1 && y < rows - 2) continue;
        var e = raw[y * cols + x];
        if (e >= 0) { edge += e; edgeN++; }
      }
    }
    var inverted = edgeN ? (edge / edgeN) > 0.5 : false;

    var lo = 0, hi = 63, seen = 0, k;
    for (k = 0; k < 64; k++) { seen += hist[k]; if (seen > used * 0.02) { lo = k; break; } }
    seen = 0;
    for (k = 63; k >= 0; k--) { seen += hist[k]; if (seen > used * 0.02) { hi = k; break; } }
    var floorV = lo / 63;
    var span = Math.max(0.12, (hi - lo) / 63);

    luma = new Float32Array(total);
    for (i = 0; i < total; i++) {
      var value = raw[i];
      if (value < 0) { luma[i] = -1; continue; }
      var s = (value - floorV) / span;
      if (s < 0) s = 0; else if (s > 1) s = 1;
      if (inverted) s = 1 - s;
      s = Math.pow(s, 1.8);
      luma[i] = s < 0.06 ? -1 : s;
    }

    needsSample = false;
  }

  /* ---------------- drawing ---------------- */

  function render(t) {
    ctx.clearRect(0, 0, boxW, boxH);

    if (!luma) {
      ctx.fillStyle = "rgba(220,226,216,0.35)";
      ctx.font = "12px " + FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(img.complete && !img.naturalWidth ? "portrait.jpg not found" : "loading", boxW / 2, boxH / 2);
      return;
    }

    var n = RAMP.length - 1;
    var wave = reduceMotion ? 0 : t * 0.0012;
    var aspect = cellH / cellW;
    var radius = Math.max(7, cols * 0.16);
    var px = pointer.x, py = pointer.y, lit = pointer.on;

    for (var y = 0; y < rows; y++) {
      var py0 = originY + y * cellH;
      var rowPhase = wave - y * 0.42;
      for (var x = 0; x < cols; x++) {
        var v = luma[y * cols + x];
        if (v < 0) continue;

        if (!reduceMotion) v += Math.sin(rowPhase * 1.9) * 0.03;

        if (lit) {
          var ddx = x - px;
          var ddy = (y - py) * aspect;
          var d = Math.sqrt(ddx * ddx + ddy * ddy);
          if (d < radius) v += (1 - d / radius) * 0.55;
        }

        if (v < 0) v = 0; else if (v > 1) v = 1;
        var idx = (v * n + 0.5) | 0;
        if (!idx) continue;

        ctx.drawImage(
          atlas, idx * atlasCellW, 0, atlasCellW, atlasCellH,
          originX + x * cellW, py0, cellW, cellH
        );
      }
    }
  }

  /* ---------------- loop ---------------- */

  var lastTime = 0;
  function loop(t) {
    requestAnimationFrame(loop);
    if (t - lastTime < 1000 / 30) return;
    lastTime = t;
    if (needsSample) sample();
    render(t);
  }

  /* ---------------- interaction ---------------- */

  function track(e) {
    var rect = stage.getBoundingClientRect();
    pointer.x = (e.clientX - rect.left - originX) / cellW;
    pointer.y = (e.clientY - rect.top - originY) / cellH;
    pointer.on = true;
  }

  stage.addEventListener("pointermove", track);
  stage.addEventListener("pointerdown", track);
  stage.addEventListener("pointerleave", function () { pointer.on = false; });

  var resizeTimer = 0;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(layout, 140);
  });

  window.addEventListener("load", function () { needsSample = true; });
  img.addEventListener("load", function () { needsSample = true; });
  img.addEventListener("error", function () { luma = null; });

  layout();
  requestAnimationFrame(loop);
})();
