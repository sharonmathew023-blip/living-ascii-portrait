(function () {
  "use strict";

  var RAMP = " .'^:;-=+*#%@";          // dark -> light
  var SAMPLE = "portrait.jpg";

  var stage = document.getElementById("stage");
  var out   = document.getElementById("out");
  var dropEl = document.getElementById("drop");
  var toastEl = document.getElementById("toast");
  var fileEl = document.getElementById("file");
  var btnPick = document.getElementById("pick");
  var btnCam = document.getElementById("cam");
  var btnSample = document.getElementById("sample");
  var detail = document.getElementById("detail");

  var cv = document.createElement("canvas");
  var ctx = cv.getContext("2d", { willReadFrequently: true });
  var mid = document.createElement("canvas");
  var mctx = mid.getContext("2d");

  var cols = 0, rows = 0, charW = 6, charH = 12;
  var luma = null;                     // per-cell brightness, -1 = empty
  var mode = "sample";                 // sample | image | camera
  var img = null;                      // loaded static image
  var video = null, stream = null;
  var mirror = false;
  var needsSample = true;
  var rect = { left: 0, top: 0 };

  var pointer = { x: -9999, y: -9999, on: false };
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- measuring ---------- */

  function measure() {
    var cs = getComputedStyle(out);
    var probe = document.createElement("span");
    probe.textContent = "00000000";
    probe.style.cssText =
      "position:absolute;left:-9999px;top:0;white-space:pre;line-height:1;" +
      "font-family:" + cs.fontFamily + ";font-size:" + cs.fontSize + ";";
    document.body.appendChild(probe);
    var r = probe.getBoundingClientRect();
    charW = r.width / 8 || 6;
    charH = r.height || 12;
    probe.remove();
  }

  function layout() {
    var cs = getComputedStyle(stage);
    var r = stage.getBoundingClientRect();
    var w = r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    var h = r.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (w < 10 || h < 10) return;

    // the slider picks how many characters fit across; the type size follows from it
    var want = parseInt(detail.value, 10) || 132;
    document.documentElement.style.setProperty("--fs", "10px");
    measure();
    var perPx = charW / 10;
    var fs = w / (want * perPx);
    fs = Math.max(5, Math.min(26, fs));
    document.documentElement.style.setProperty("--fs", fs.toFixed(2) + "px");

    measure();
    cols = Math.max(20, Math.min(240, Math.floor(w / charW)));
    rows = Math.max(12, Math.min(160, Math.floor(h / charH)));
    needsSample = true;
  }

  /* ---------- turning a picture into brightness cells ---------- */

  function sample(source) {
    if (!cols || !rows || !source) return;
    var iw = source.naturalWidth || source.videoWidth || source.width;
    var ih = source.naturalHeight || source.videoHeight || source.height;
    if (!iw || !ih) return;

    // keep the picture's true shape, given that a character cell is taller than it is wide
    var ratio = (iw / ih) * (charH / charW);
    var cw, ch;
    if (cols / rows > ratio) { ch = rows; cw = ch * ratio; }
    else { cw = cols; ch = cw / ratio; }
    cw *= 0.97; ch *= 0.97;
    if (cw > cols) cw = cols;
    if (ch > rows) ch = rows;

    var bw = Math.max(1, Math.round(cw));
    var bh = Math.max(1, Math.round(ch));
    var dx = Math.round((cols - bw) / 2);
    var dy = Math.round((rows - bh) / 2);

    cv.width = cols; cv.height = rows;
    ctx.clearRect(0, 0, cols, rows);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    // shrink in two steps so single bright pixels do not dominate a cell
    if (!mid.width) mid.width = 1;
    mid.width = cols * 4;
    mid.height = rows * 4;
    mctx.clearRect(0, 0, mid.width, mid.height);
    mctx.imageSmoothingEnabled = true;
    mctx.imageSmoothingQuality = "high";

    if (mirror) {
      mctx.save();
      mctx.translate((dx + bw) * 4, dy * 4);
      mctx.scale(-1, 1);
      mctx.drawImage(source, 0, 0, bw * 4, bh * 4);
      mctx.restore();
    } else {
      mctx.drawImage(source, dx * 4, dy * 4, bw * 4, bh * 4);
    }
    ctx.clearRect(0, 0, cols, rows);
    ctx.drawImage(mid, 0, 0, cols, rows);

    var data = ctx.getImageData(0, 0, cols, rows).data;
    var raw = new Float32Array(cols * rows);
    var hist = new Uint32Array(64);
    var ar = 0, ag = 0, ab = 0, an = 0, i, p;

    for (i = 0, p = 0; i < raw.length; i++, p += 4) {
      if (data[p + 3] < 12) { raw[i] = -1; continue; }
      var r = data[p], g = data[p + 1], b = data[p + 2];
      var v = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      raw[i] = v;
      hist[Math.min(63, (v * 63) | 0)]++;
      ar += r; ag += g; ab += b; an++;
    }
    if (!an) return;

    // stretch whatever lighting the picture happens to have across the whole ramp,
    // so a dim photo and a bright photo both end up with a readable face
    var lo = 0, hi = 63, seen = 0, k;
    for (k = 0; k < 64; k++) { seen += hist[k]; if (seen > an * 0.02) { lo = k; break; } }
    seen = 0;
    for (k = 63; k >= 0; k--) { seen += hist[k]; if (seen > an * 0.02) { hi = k; break; } }
    var floorValue = lo / 63;
    var span = Math.max(0.12, (hi - lo) / 63);

    luma = new Float32Array(cols * rows);
    for (i = 0; i < raw.length; i++) {
      var value = raw[i];
      if (value < 0) { luma[i] = -1; continue; }
      var s = (value - floorValue) / span;
      if (s < 0) s = 0; else if (s > 1) s = 1;
      s = Math.pow(s, 1.75);         // keep bright skin in the middle of the ramp
      luma[i] = s < 0.05 ? -1 : s;
    }

    tint(ar / an, ag / an, ab / an);
    needsSample = false;
  }

  // borrow a soft hue from the photo so the ink belongs to it
  function tint(r, g, b) {
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var l = (max + min) / 2 / 255;
    var d = max - min;
    var s = d === 0 ? 0 : d / (255 - Math.abs(2 * l * 255 - 255));
    var h = 38, deg;
    if (d !== 0) {
      if (max === r) deg = ((g - b) / d) % 6;
      else if (max === g) deg = (b - r) / d + 2;
      else deg = (r - g) / d + 4;
      h = (deg * 60 + 360) % 360;
    }
    var ink = "hsl(" + Math.round(h) + " " + Math.round(Math.min(0.32, s) * 100) + "% 90%)";
    document.documentElement.style.setProperty("--ink", ink);
  }

  /* ---------- drawing ---------- */

  function draw(t) {
    if (!luma) return;

    var n = RAMP.length - 1;
    var wave = reduceMotion ? 0 : t * 0.0011;
    var aspect = charH / charW;
    var radius = Math.max(9, cols * 0.17);
    var px = pointer.x, py = pointer.y, lit = pointer.on;
    var lines = new Array(rows);

    for (var y = 0; y < rows; y++) {
      var line = "";
      var rowWave = wave - y * 0.4;
      for (var x = 0; x < cols; x++) {
        var v = luma[y * cols + x];
        if (v < 0) { line += " "; continue; }

        if (!reduceMotion) v += Math.sin(rowWave * 1.9) * 0.035;

        if (lit) {
          var ddx = x - px;
          var ddy = (y - py) * aspect;
          var d = Math.sqrt(ddx * ddx + ddy * ddy);
          if (d < radius) v += (1 - d / radius) * 0.6;
        }

        if (v < 0) v = 0; else if (v > 1) v = 1;
        line += RAMP[(v * n + 0.5) | 0];
      }
      lines[y] = line;
    }

    out.textContent = lines.join("\n");
    rect = out.getBoundingClientRect();
  }

  var last = 0;
  function loop(t) {
    requestAnimationFrame(loop);
    var step = mode === "camera" ? 1000 / 26 : 1000 / 30;
    if (t - last < step) return;
    last = t;
    if (needsSample) sample(currentSource());
    draw(t);
  }

  function currentSource() {
    if (mode === "camera") return video;
    return img;
  }

  /* ---------- sources ---------- */

  function loadSample() {
    stopCamera();
    var next = new Image();
    next.onload = function () {
      img = next;
      mode = "sample";
      mirror = false;
      needsSample = true;
      pressed();
    };
    next.onerror = function () {
      out.textContent = "drop a photo";
      showToast("The sample portrait is missing. Drop a photo to get started.");
    };
    next.src = SAMPLE;
  }

  function useFile(file) {
    if (!file || !/^image\//.test(file.type)) {
      showToast("That file is not an image.");
      return;
    }
    stopCamera();
    var url = URL.createObjectURL(file);
    var next = new Image();
    next.onload = function () {
      img = next;
      mode = "image";
      mirror = false;
      needsSample = true;
      pressed();
      URL.revokeObjectURL(url);
    };
    next.onerror = function () {
      URL.revokeObjectURL(url);
      showToast("That image could not be read.");
    };
    next.src = url;
  }

  function pressed() {
    btnSample.setAttribute("aria-pressed", String(mode === "sample"));
    btnCam.setAttribute("aria-pressed", String(mode === "camera"));
  }

  function stopCamera() {
    if (stream) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null;
    }
    if (video) { video.srcObject = null; }
  }

  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast("This browser cannot open a camera. Try a photo instead.");
      return;
    }
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false
    }).then(function (s) {
      stream = s;
      if (!video) {
        video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.setAttribute("playsinline", "");
      }
      video.srcObject = s;
      var playing = video.play();
      if (playing && playing.catch) playing.catch(function () {});
      mode = "camera";
      mirror = true;
      needsSample = true;
      pressed();
    }).catch(function (err) {
      showToast(err && err.name === "NotAllowedError"
        ? "Camera permission was declined."
        : "No camera available here. Try a photo instead.");
    });
  }

  /* ---------- toast ---------- */

  var toastTimer = 0;
  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("on"); }, 3600);
  }

  /* ---------- wiring ---------- */

  btnPick.addEventListener("click", function () { fileEl.click(); });

  btnCam.addEventListener("click", function () {
    if (mode === "camera") { loadSample(); return; }
    startCamera();
  });

  btnSample.addEventListener("click", loadSample);

  fileEl.addEventListener("change", function () {
    useFile(fileEl.files && fileEl.files[0]);
    fileEl.value = "";
  });

  detail.addEventListener("input", layout);

  window.addEventListener("resize", function () {
    layout();
  });

  stage.addEventListener("pointermove", function (e) {
    pointer.x = (e.clientX - rect.left) / charW;
    pointer.y = (e.clientY - rect.top) / charH;
    pointer.on = true;
  });
  stage.addEventListener("pointerleave", function () { pointer.on = false; });

  var dragDepth = 0;
  window.addEventListener("dragenter", function (e) {
    if (!e.dataTransfer || e.dataTransfer.types.indexOf("Files") === -1) return;
    dragDepth++;
    dropEl.classList.add("on");
  });
  window.addEventListener("dragover", function (e) { e.preventDefault(); });
  window.addEventListener("dragleave", function () {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropEl.classList.remove("on");
  });
  window.addEventListener("drop", function (e) {
    e.preventDefault();
    dragDepth = 0;
    dropEl.classList.remove("on");
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
      useFile(e.dataTransfer.files[0]);
    }
  });

  document.addEventListener("visibilitychange", function () {
    if (document.hidden && mode === "camera") loadSample();
  });

  layout();
  loadSample();
  pressed();
  requestAnimationFrame(loop);
})();
