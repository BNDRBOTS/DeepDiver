/**
 * Generates every raster brand asset shipped by the client:
 *   client/public/apple-touch-icon.png   180×180
 *   client/public/og-image.png           1200×630  (Open Graph / Twitter card)
 *   client/public/favicon-32.png         32×32
 *   client/public/icon-192.png           192×192  (PWA manifest)
 *   client/public/icon-512.png           512×512  (PWA manifest)
 *
 * Implementation: zero dependencies beyond Node's zlib — a tiny software
 * rasterizer draws the DeepDiver sonar mark with anti-aliased coverage and
 * encodes truecolour RGBA PNGs. Deterministic: the same byte output every run.
 *
 * Usage: node scripts/generate-assets.mjs
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "client", "public");

/* ── PNG encoder ─────────────────────────────────────────────────────────── */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

/* ── tiny signed-distance rasterizer ────────────────────────────────────── */

function makeCanvas(width, height, bg = [5, 5, 7, 255]) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = bg[3];
  }
  return { width, height, data };
}

/** Blend `color` (with coverage alpha 0..1) over the canvas pixel. */
function blend(canvas, x, y, color, coverage) {
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height || coverage <= 0) return;
  const a = Math.min(1, coverage) * (color[3] ?? 255) / 255;
  const idx = (y * canvas.width + x) * 4;
  const dst = canvas.data;
  const outA = a + (dst[idx + 3] / 255) * (1 - a);
  if (outA <= 0) return;
  for (let c = 0; c < 3; c++) {
    const src = color[c] / 255;
    const d = dst[idx + c] / 255;
    dst[idx + c] = Math.round(((src * a + d * (dst[idx + 3] / 255) * (1 - a)) / outA) * 255);
  }
  dst[idx + 3] = Math.round(outA * 255);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}
function clamp01(t) {
  return Math.max(0, Math.min(1, t));
}

/** Gradient across the mark: orchid → mint (matches the brand gradient). */
function brandColor(t) {
  const stops = [
    [0, [255, 122, 224]],
    [0.55, [144, 255, 203]],
    [1, [95, 230, 174]],
  ];
  const p = clamp01(t);
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (p <= t1) {
      const k = (p - t0) / (t1 - t0);
      return [lerp(c0[0], c1[0], k), lerp(c0[1], c1[1], k), lerp(c0[2], c1[2], k), 255];
    }
  }
  return [...stops[stops.length - 1][1], 255];
}

/**
 * Draw the DeepDiver mark into `canvas` occupying the square centred at
 * (cx, cy) with half-extent `r` (i.e. the mark spans 2r × 2r).
 * Shapes: rounded panel, sonar ring, centre dot, dive stem, two accent ticks.
 */
function drawMark(canvas, cx, cy, r, opts = {}) {
  const { withPanel = true } = opts;
  const aa = Math.max(1, r * 0.012); // 1px anti-alias band in mark units

  // Rounded-rectangle panel
  const panelR = r * 0.5; // corner radius
  const half = r * 1.0;
  // Ring + dot geometry (normalised to the 64px SVG viewBox: cy 29, r 13, dot 4.5)
  const ringCy = cy - r * (3 / 32);
  const ringR = r * (13 / 32);
  const ringW = r * (3.5 / 32);
  const dotR = r * (4.5 / 32);
  const stemTop = cy + r * (42 / 32 - 32 / 32 + 0.5 - 0.5); // 42 in viewbox, centre 32 → +10/32
  const stemTopY = cy + r * ((42 - 32) / 32);
  const stemBottomY = cy + r * ((51 - 32) / 32);
  const stemHalfW = r * (3.5 / 64);
  const baseHalfW = r * (15 / 64);
  const tickLen = r * (6 / 32);
  const tickW = r * (2.6 / 64);

  const x0 = Math.max(0, Math.floor(cx - half - 2));
  const x1 = Math.min(canvas.width - 1, Math.ceil(cx + half + 2));
  const y0 = Math.max(0, Math.floor(cy - half - 2));
  const y1 = Math.min(canvas.height - 1, Math.ceil(cy + half + 2));

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      // Panel (dark rounded square with a hairline border)
      if (withPanel) {
        const qx = Math.abs(px - cx) - (half - panelR);
        const qy = Math.abs(py - cy) - (half - panelR);
        const dRect = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - panelR;
        const panelCov = clamp01(-dRect / aa);
        if (panelCov > 0) {
          blend(canvas, x, y, [10, 10, 15, 255], panelCov);
          // Hairline border
          const borderCov = clamp01(1 - Math.abs(dRect + r * 0.015) / (r * 0.015 + aa)) * panelCov;
          if (borderCov > 0) blend(canvas, x, y, [255, 255, 255, 26], borderCov);
        }
      }

      const gradT = clamp01((px - (cx - half)) / (2 * half) * 0.55 + (py - (cy - half)) / (2 * half) * 0.45);
      const col = brandColor(gradT);
      const orchid = [255, 122, 224, 255];

      // Sonar ring
      const dRing = Math.abs(Math.hypot(px - cx, py - ringCy) - ringR) - ringW / 2;
      const ringCov = clamp01(-dRing / aa);
      if (ringCov > 0) blend(canvas, x, y, col, ringCov);

      // Centre dot
      const dDot = Math.hypot(px - cx, py - ringCy) - dotR;
      const dotCov = clamp01(-dDot / aa);
      if (dotCov > 0) blend(canvas, x, y, col, dotCov);

      // Dive stem (vertical bar)
      const inStem = Math.abs(px - cx) <= stemHalfW && py >= stemTopY && py <= stemBottomY;
      if (inStem) {
        const edge = Math.min(stemHalfW - Math.abs(px - cx), py - stemTopY, stemBottomY - py);
        blend(canvas, x, y, col, clamp01(edge / aa));
      }

      // Base bar (rounded horizontal)
      if (Math.abs(py - stemBottomY) <= stemHalfW && Math.abs(px - cx) <= baseHalfW) {
        const edge = Math.min(stemHalfW - Math.abs(py - stemBottomY), baseHalfW - Math.abs(px - cx));
        blend(canvas, x, y, col, clamp01(edge / aa));
      }

      // Accent ticks (orchid diagonals at the top-left and top-right of the ring)
      // Left tick: viewBox (20,18) → (24,14); right tick: (44,18) → (48,14)
      const ticks = [
        { ax: cx + r * (20 - 32) / 32, ay: ringCy + r * (18 - 29) / 32, bx: cx + r * (24 - 32) / 32, by: ringCy + r * (14 - 29) / 32 },
        { ax: cx + r * (44 - 32) / 32, ay: ringCy + r * (18 - 29) / 32, bx: cx + r * (48 - 32) / 32, by: ringCy + r * (14 - 29) / 32 },
      ];
      for (const t of ticks) {
        const vx = t.bx - t.ax;
        const vy = t.by - t.ay;
        const len2 = vx * vx + vy * vy;
        const proj = clamp01(((px - t.ax) * vx + (py - t.ay) * vy) / len2);
        const dx = px - (t.ax + vx * proj);
        const dy = py - (t.ay + vy * proj);
        const d = Math.hypot(dx, dy) - tickW / 2;
        const cov = clamp01(-d / aa);
        if (cov > 0) blend(canvas, x, y, orchid, cov);
      }
    }
  }
  void stemTop;
  void tickLen;
}

function makeIcon(size) {
  const canvas = makeCanvas(size, size, [0, 0, 0, 0]); // transparent outside the rounded panel
  drawMark(canvas, size / 2, size / 2, size * 0.47, { withPanel: true });
  return encodePng(size, size, canvas.data);
}

function makeOgImage() {
  const W = 1200;
  const H = 630;
  const canvas = makeCanvas(W, H, [5, 5, 7, 255]);
  // Aurora glows (soft radial falloff, additive-ish blend)
  const glows = [
    { x: W * 0.22, y: H * 0.22, r: W * 0.42, color: [255, 122, 224], alpha: 0.0 },
    { x: W * 0.8, y: H * 0.3, r: W * 0.38, color: [144, 255, 203], alpha: 0.0 },
    { x: W * 0.5, y: H * 0.95, r: W * 0.45, color: [125, 211, 252], alpha: 0.0 },
  ];
  for (const g of glows) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const d = Math.hypot(x - g.x, y - g.y) / g.r;
        if (d < 1) {
          const falloff = (1 - d) ** 2.2;
          blend(canvas, x, y, [...g.color, 255], falloff * 0.22);
        }
      }
    }
  }
  // Faint grid
  for (let y = 0; y < H; y += 44) {
    for (let x = 0; x < W; x++) blend(canvas, x, y, [255, 255, 255, 255], 0.035);
  }
  for (let x = 0; x < W; x += 44) {
    for (let y = 0; y < H; y++) blend(canvas, x, y, [255, 255, 255, 255], 0.035);
  }

  // Mark on the left
  drawMark(canvas, 210, H / 2, 128, { withPanel: true });

  // A tiny 5×7 pixel font for the wordmark and tagline.
  const FONT = {
    D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    e: ["00000", "00000", "01110", "10001", "11111", "10000", "01110"],
    p: ["00000", "00000", "11110", "10001", "11110", "10000", "10000"],
    v: ["00000", "00000", "10001", "10001", "10001", "01010", "00100"],
    i: ["00100", "00000", "01100", "00100", "00100", "00100", "01110"],
    r: ["00000", "00000", "10110", "11001", "10000", "10000", "10000"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
    A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
    R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    s: ["00000", "00000", "01111", "10000", "01110", "00001", "11110"],
    a: ["00000", "00000", "01110", "00001", "01111", "10001", "01111"],
    c: ["00000", "00000", "01110", "10000", "10000", "10001", "01110"],
    h: ["10000", "10000", "10110", "11001", "10001", "10001", "10001"],
    t: ["00100", "00100", "11111", "00100", "00100", "00101", "00010"],
    w: ["00000", "00000", "10001", "10001", "10101", "10101", "01010"],
    d: ["00001", "00001", "01111", "10001", "10001", "10001", "01111"],
    c2: ["00000", "00000", "01110", "10000", "10000", "10001", "01110"],
    o: ["00000", "00000", "01110", "10001", "10001", "10001", "01110"],
    k: ["10000", "10000", "10010", "10100", "11000", "10100", "10010"],
    u: ["00000", "00000", "10001", "10001", "10001", "10011", "01101"],
    n: ["00000", "00000", "10110", "11001", "10001", "10001", "10001"],
    f: ["00010", "00100", "11111", "00100", "00100", "00100", "00100"],
  };

  function drawText(text, startX, startY, scale, color) {
    let cursor = startX;
    for (const ch of text) {
      const glyph = FONT[ch] ?? FONT[" "];
      for (let row = 0; row < glyph.length; row++) {
        for (let col = 0; col < glyph[row].length; col++) {
          if (glyph[row][col] === "1") {
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                blend(canvas, cursor + col * scale + sx, startY + row * scale + sy, color, 1);
              }
            }
          }
        }
      }
      cursor += (glyph[0].length + 1) * scale;
    }
  }

  drawText("DeepDiver", 388, 244, 11, [247, 248, 251, 255]);
  drawText("AI research reports", 392, 340, 4, [144, 255, 203, 255]);
  drawText("with sources and fact checks", 392, 386, 3, [185, 191, 206, 255]);
  return encodePng(W, H, canvas.data);
}

/* ── write files ─────────────────────────────────────────────────────────── */

const outputs = [
  ["apple-touch-icon.png", () => makeIcon(180)],
  ["favicon-32.png", () => makeIcon(32)],
  ["icon-192.png", () => makeIcon(192)],
  ["icon-512.png", () => makeIcon(512)],
  ["og-image.png", () => makeOgImage()],
];

fs.mkdirSync(PUBLIC, { recursive: true });
for (const [name, build] of outputs) {
  const png = build();
  fs.writeFileSync(path.join(PUBLIC, name), png);
  console.log(`${name.padEnd(24)} ${String(png.length).padStart(8)} bytes`);
}
