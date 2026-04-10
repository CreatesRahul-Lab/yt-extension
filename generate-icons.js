// generate-icons.js — Run with Node.js to produce PNG icons
// Requires: npm install canvas
// Usage: node generate-icons.js

const { createCanvas } = require('canvas');
const fs = require('fs');
const path = require('path');

const SIZES = [16, 32, 48, 128];

function drawIcon(size) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const r = size / 2;
  const cx = r;
  const cy = r;

  // Red circle background
  ctx.fillStyle = '#FF0000';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // White play triangle
  const triW = size * 0.45;
  const triH = size * 0.5;
  const tx = cx - triW * 0.35;
  const ty = cy - triH / 2;

  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(tx, ty + triH);
  ctx.lineTo(tx + triW, cy);
  ctx.closePath();
  ctx.fill();

  return canvas.toBuffer('image/png');
}

const iconsDir = path.join(__dirname, 'icons');
if (!fs.existsSync(iconsDir)) fs.mkdirSync(iconsDir);

SIZES.forEach((size) => {
  const buf = drawIcon(size);
  const outPath = path.join(iconsDir, `icon${size}.png`);
  fs.writeFileSync(outPath, buf);
  console.log(`Written: ${outPath}`);
});

console.log('Icons generated successfully.');
