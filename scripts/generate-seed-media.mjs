import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, "../apps/web/public/seed-media");

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, pixelFn) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixelFn(x, y, width, height);
      const idx = rowStart + 1 + x * 3;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function mix(a, b, t) {
  return Math.round(a + (b - a) * Math.max(0, Math.min(1, t)));
}

const ARTWORKS = [
  {
    file: "ceramic-vessel.png",
    w: 480,
    h: 360,
    draw(x, y, w, h) {
      const nx = x / w;
      const ny = y / h;
      const bg = [mix(248, 236, ny), mix(243, 228, ny), mix(233, 214, ny)];
      // Centered ceramic vessel silhouette + warm glaze highlight
      const cx = (nx - 0.5) * 1.3;
      const cy = (ny - 0.56) * 1.25;
      const waist = 0.25 + 0.08 * Math.sin(ny * Math.PI * 2.2);
      if (Math.abs(cx) < waist && Math.abs(cy) < 0.36) {
        const shade = (cx / waist + 1) * 0.5;
        return [mix(178, 124, shade), mix(82, 52, shade), mix(52, 34, shade)];
      }
      if (ny > 0.85) return [218, 206, 188];
      return bg;
    },
  },
  {
    file: "handloom-throw.png",
    w: 480,
    h: 360,
    draw(x, y, w, h) {
      const nx = x / w;
      const ny = y / h;
      const stripe = Math.floor((x + y) / 18) % 2 === 0;
      if (nx > 0.16 && nx < 0.84 && ny > 0.18 && ny < 0.82) {
        if (Math.abs(ny - 0.5) < 0.06) return [194, 86, 45];
        return stripe ? [22, 58, 50] : [35, 79, 68];
      }
      return [244, 238, 227];
    },
  },
  {
    file: "brass-lamp.png",
    w: 480,
    h: 360,
    draw(x, y, w, h) {
      const nx = x / w - 0.5;
      const ny = y / h - 0.55;
      const dist = Math.hypot(nx * 1.1, ny);
      if (dist < 0.22 || (Math.abs(nx) < 0.28 && Math.abs(ny - 0.16) < 0.05)) {
        const sheen = Math.max(0, 1 - dist * 3);
        return [mix(165, 225, sheen), mix(126, 188, sheen), mix(46, 86, sheen)];
      }
      return [247, 241, 231];
    },
  },
  {
    file: "teak-bowl.png",
    w: 480,
    h: 360,
    draw(x, y, w, h) {
      const nx = x / w - 0.5;
      const ny = y / h - 0.52;
      if (ny > -0.05 && ny < 0.24 && Math.abs(nx) < 0.34 - ny * 0.45) {
        const grain = Math.sin(x * 0.12 + Math.cos(y * 0.08) * 2) * 0.5 + 0.5;
        return [mix(118, 152, grain), mix(72, 98, grain), mix(40, 56, grain)];
      }
      return [246, 240, 230];
    },
  },
  {
    file: "paper-journal.png",
    w: 480,
    h: 360,
    draw(x, y, w, h) {
      const nx = x / w;
      const ny = y / h;
      if (nx > 0.26 && nx < 0.74 && ny > 0.15 && ny < 0.85) {
        if (nx < 0.31) return [194, 86, 45];
        if (nx > 0.46 && nx < 0.54 && ny > 0.38 && ny < 0.56) return [22, 58, 50];
        return [238, 229, 212];
      }
      return [248, 244, 236];
    },
  },
  {
    file: "store-banner-craft.png",
    w: 800,
    h: 260,
    draw(x, y, w, h) {
      const nx = x / w;
      const ny = y / h;
      const band = Math.sin(nx * 10 + ny * 3) * 0.5 + 0.5;
      return [mix(22, 34, band), mix(58, 82, band), mix(50, 69, band)];
    },
  },
];

fs.mkdirSync(outDir, { recursive: true });
for (const art of ARTWORKS) {
  const buf = encodePng(art.w, art.h, art.draw);
  fs.writeFileSync(path.join(outDir, art.file), buf);
  console.log(`Generated ${art.file} (${buf.length} bytes)`);
}
