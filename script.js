const canvas = document.getElementById("ascii");
const ctx = canvas.getContext("2d");
const image = document.getElementById("source");

const characters = " .:-=+*#%@";
const cellWidth = 7;
const cellHeight = 10;

let width = 0;
let height = 0;
let mouseX = 0;
let mouseY = 0;
let targetX = 0;
let targetY = 0;
let time = 0;
let pointerActive = false;

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  width = Math.floor(rect.width);
  height = Math.floor(rect.height);

  canvas.width = width * dpr;
  canvas.height = height * dpr;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawPortrait() {
  if (!image.complete || !image.naturalWidth) return;

  ctx.clearRect(0, 0, width, height);

  const cols = Math.floor(width / cellWidth);
  const rows = Math.floor(height / cellHeight);

  const offscreen = document.createElement("canvas");
  offscreen.width = cols;
  offscreen.height = rows;

  const offCtx = offscreen.getContext("2d");

  // A character cell is taller than it is wide, so the image has to be
  // squashed by the same amount to keep the photo's real proportions.
  const aspect =
    (image.naturalWidth / image.naturalHeight) * (cellHeight / cellWidth);

  let imgW = cols;
  let imgH = cols / aspect;

  if (imgH > rows) {
    imgH = rows;
    imgW = rows * aspect;
  }

  const offsetX = (cols - imgW) / 2;
  const offsetY = (rows - imgH) / 2;

  offCtx.fillStyle = "#fff";
  offCtx.fillRect(0, 0, cols, rows);
  offCtx.drawImage(
    image,
    offsetX,
    offsetY,
    imgW,
    imgH
  );

  const pixels = offCtx.getImageData(0, 0, cols, rows).data;

  ctx.font = `${cellHeight}px monospace`;
  ctx.textBaseline = "top";

  const reveal = Math.min(time / 100, 1);

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const index = (y * cols + x) * 4;

      const r = pixels[index];
      const g = pixels[index + 1];
      const b = pixels[index + 2];

      const brightness = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
      const charIndex = Math.floor(
        (1 - brightness) * (characters.length - 1)
      );

      const char = characters[charIndex];

      // Subtle cursor distortion around the portrait.
      const dx = x - targetX;
      const dy = y - targetY;
      const distance = Math.sqrt(dx * dx + dy * dy);

      const movement = Math.max(0, 1 - distance / 18);
      const shiftX = Math.sin(time * 0.02 + y * 0.08) * movement * 2;

      // Cinematic reveal from the center.
      const centerDistance = Math.sqrt(
        Math.pow(x - cols / 2, 2) +
        Math.pow(y - rows / 2, 2)
      );

      if (centerDistance > reveal * Math.max(cols, rows)) continue;

      const alpha = 0.35 + brightness * 0.65;

      ctx.fillStyle = `rgba(201,255,66,${alpha})`;
      ctx.fillText(
        char,
        x * cellWidth + shiftX,
        y * cellHeight
      );
    }
  }
}

function animate() {
  time++;

  // Drift slowly on its own so the portrait still moves on a phone,
  // where there is no cursor to follow.
  if (!pointerActive) {
    targetX = width / cellWidth / 2 + Math.sin(time * 0.015) * 9;
    targetY = height / cellHeight / 2 + Math.cos(time * 0.011) * 6;
  }

  mouseX += (targetX - mouseX) * 0.06;
  mouseY += (targetY - mouseY) * 0.06;

  drawPortrait();
  requestAnimationFrame(animate);
}

canvas.addEventListener("pointermove", (event) => {
  const rect = canvas.getBoundingClientRect();

  pointerActive = true;

  targetX = ((event.clientX - rect.left) / rect.width) *
    (width / cellWidth);

  targetY = ((event.clientY - rect.top) / rect.height) *
    (height / cellHeight);
});

canvas.addEventListener("pointerleave", () => {
  pointerActive = false;
});

image.addEventListener("load", () => {
  resizeCanvas();
  animate();
});

window.addEventListener("resize", resizeCanvas);

if (image.complete) {
  resizeCanvas();
  animate();
}
