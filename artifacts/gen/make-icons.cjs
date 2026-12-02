// Every app icon and favicon, rendered from the one mark definition in ./mark.cjs.
//
// The previous set was redrawn by hand (a solid pointy triangle and fat pills), which read close to
// the logo but was not the logo. This renders the actual glyph: the same four stroked paths, the
// same 2-unit round-capped strokes, the same #38bdf8 / #facc15, so an icon and the splash screen are
// the same drawing at two sizes.
//
// What each output keeps:
//   full-bleed square   icons/icon-192, icons/icon-512 — no baked corners, the launcher masks them
//   maskable safe zone  icons/icon-maskable-512 — ink inside the middle 80% circle
//   opaque iOS artwork  icons/apple-touch-icon — no alpha channel at all, iOS rounds it itself
//
// Usage: node make-icons.cjs        (NODE_PATH needs a node_modules with sharp)
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');
const { markSvg, INK, BG } = require('./mark.cjs');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const ICONS = path.join(PUBLIC, 'icons');
const SS = 4; // supersample, then downsample with lanczos3

// Ink width as a fraction of the square. 0.62 leaves the mark a comfortable margin on a phone tile.
const ICON_INK = 0.62;
// Maskable: a launcher may keep only the middle 80%, i.e. a circle of radius 0.4 x size. The mark's
// half-diagonal is 0.5 * inkWidth * sqrt(1 + (INK.h/INK.w)^2) = 0.6348 * inkWidth, so 0.58 of the
// square puts every stroke inside that circle with room to spare.
const MASKABLE_INK = 0.58;

// Favicons are the same drawing at 16-48 px, where a 2-unit stroke lands on barely one pixel. The
// mark is drawn larger in the tile at those sizes (optical sizing), never redrawn: its internal
// proportions and colours are untouched, only its share of the square.
const FAVICON_INK = { 16: 0.78, 32: 0.70, 48: 0.66 };
const faviconInk = (size) => FAVICON_INK[size] || ICON_INK;

async function png(size, inkWidth, { opaque = false } = {}) {
  let img = sharp(Buffer.from(markSvg(size * SS, { inkWidth: inkWidth * SS }))).resize(size, size, {
    kernel: 'lanczos3'
  });
  if (opaque) img = img.flatten({ background: BG }).removeAlpha();
  return img.png({ compressionLevel: 9 }).toBuffer();
}

async function write(file, buffer) {
  fs.writeFileSync(file, buffer);
  // sharp cannot read .ico back, so only PNGs are re-measured for the log line.
  const meta = file.endsWith('.png') ? await sharp(file).metadata() : { width: '-', height: '-', hasAlpha: true };
  console.log(
    `${path.relative(PUBLIC, file).padEnd(30)} ${meta.width}x${meta.height} ${meta.hasAlpha ? 'alpha' : 'opaque'} ${buffer.length} bytes`
  );
}

/** An .ico holding PNG entries (Vista and every current browser read those). */
async function buildIco(sizes) {
  const entries = [];
  for (const size of sizes) entries.push({ size, data: await png(size, size * faviconInk(size)) });

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(entries.length, 4);

  const dir = Buffer.alloc(entries.length * 16);
  let offset = 6 + entries.length * 16;
  entries.forEach((entry, i) => {
    const at = i * 16;
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, at); // 0 means 256
    dir.writeUInt8(entry.size >= 256 ? 0 : entry.size, at + 1);
    dir.writeUInt8(0, at + 2); // palette colours
    dir.writeUInt8(0, at + 3); // reserved
    dir.writeUInt16LE(1, at + 4); // colour planes
    dir.writeUInt16LE(32, at + 6); // bits per pixel
    dir.writeUInt32LE(entry.data.length, at + 8);
    dir.writeUInt32LE(offset, at + 12);
    offset += entry.data.length;
  });

  return Buffer.concat([header, dir, ...entries.map((entry) => entry.data)]);
}

(async () => {
  // Android / desktop PWA: full-bleed square, launcher applies its own mask.
  await write(path.join(ICONS, 'icon-512.png'), await png(512, 512 * ICON_INK));
  await write(path.join(ICONS, 'icon-192.png'), await png(192, 192 * ICON_INK));
  // Maskable: same drawing, shrunk into the safe circle.
  await write(path.join(ICONS, 'icon-maskable-512.png'), await png(512, 512 * MASKABLE_INK));
  // iOS home screen: 180x180 with no alpha — iOS masks it and dislikes transparency.
  await write(path.join(ICONS, 'apple-touch-icon.png'), await png(180, 180 * ICON_INK, { opaque: true }));

  // Browser tab / bookmark favicons, from the same geometry at a larger optical size.
  await write(path.join(ICONS, 'icon-32.png'), await png(32, 32 * faviconInk(32)));
  await write(path.join(ICONS, 'icon-16.png'), await png(16, 16 * faviconInk(16)));
  await write(path.join(PUBLIC, 'favicon.ico'), await buildIco([16, 32, 48]));

  // The scalable favicon is the same drawing as an SVG, full-bleed like the icons.
  const svg = markSvg(512, { inkWidth: 512 * ICON_INK });
  fs.writeFileSync(path.join(PUBLIC, 'favicon.svg'), `${svg}\n`);
  console.log(`${'favicon.svg'.padEnd(30)} vector, ink ${(512 * ICON_INK).toFixed(0)} of 512`);
  console.log(`mark ink box ${INK.w}x${INK.h.toFixed(5)} units, aspect ${(INK.h / INK.w).toFixed(5)}`);
})();
