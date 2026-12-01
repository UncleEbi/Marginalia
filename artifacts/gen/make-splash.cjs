// Every iOS startup image in public/icons/splash, rendered from the one mark definition in
// ./mark.cjs plus the Marginalia wordmark, on #0b1120.
//
// The wordmark (artifacts/gen/wordmark.png) is the real artwork, so typeface, weight and tracking
// stay identical to the shipped splash images. The mark used to be re-derived here; it now comes from
// mark.cjs, the same file the app icons are drawn from, so the splash and the home-screen icon are
// the same drawing.
//
// Output keeps each file's existing name and pixel size.
//
// Usage: node make-splash.cjs [wordmark.png]
//   NODE_PATH must include a node_modules with sharp installed.
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');
const { markSvgSized, aspect } = require('./mark.cjs');

const DIR = path.join(__dirname, '..', '..', 'public', 'icons', 'splash');
const WORDMARK = path.resolve(process.argv[2] || path.join(__dirname, 'wordmark.png'));

const BG = '#0b1120';

// Layout ratios measured from the original splash set: the mark is 0.1885 x the short side wide, the
// wordmark is 0.424 of the old mark's height, the gap 1.02 of it, and the group sits 5% below centre.
const MARK_WIDTH_OF_SHORT_SIDE = 0.1885;
const OLD_MARK_HEIGHT_OF_SHORT_SIDE = 0.124;
const WORDMARK_OF_MARK = 0.424;
const GAP_OF_MARK = 1.02;
const BELOW_CENTER = 0.05;

async function render(file, wordmark) {
  const target = path.join(DIR, file);
  const { width: w, height: h } = await sharp(target).metadata();
  const short = Math.min(w, h);

  const oldMarkH = Math.round(OLD_MARK_HEIGHT_OF_SHORT_SIDE * short);
  const markW = Math.round(MARK_WIDTH_OF_SHORT_SIDE * short);
  const markH = Math.round(markW * aspect);
  const wordH = Math.round(WORDMARK_OF_MARK * oldMarkH);
  const gap = Math.round(GAP_OF_MARK * oldMarkH);

  const groupH = markH + gap + wordH;
  const top = Math.round((h - groupH) / 2 + BELOW_CENTER * short);
  const wordW = Math.round((wordmark.width / wordmark.height) * wordH);

  const markPng = await sharp(Buffer.from(markSvgSized(markW, markH, markW))).png().toBuffer();
  const wordPng = await sharp(wordmark.path).resize(wordW, wordH, { kernel: 'lanczos3' }).png().toBuffer();

  const tmp = path.join(DIR, `.${file}.tmp`);
  await sharp({ create: { width: w, height: h, channels: 4, background: BG } })
    .composite([
      { input: markPng, left: Math.round((w - markW) / 2), top },
      { input: wordPng, left: Math.round((w - wordW) / 2), top: top + markH + gap }
    ])
    .png({ compressionLevel: 9 })
    .toFile(tmp);
  fs.renameSync(tmp, target);
  console.log(`${file.padEnd(42)} ${w}x${h}  mark ${markW}x${markH}  wordmark ${wordW}x${wordH}`);
}

(async () => {
  if (!fs.existsSync(WORDMARK)) throw new Error(`wordmark artwork not found: ${WORDMARK}`);
  const wordmark = { path: WORDMARK, ...(await sharp(WORDMARK).metadata()) };
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.png')).sort();
  if (!files.length) throw new Error(`no PNGs found in ${DIR}`);
  for (const file of files) await render(file, wordmark);
  console.log(`\n${files.length} splash images rendered from the mark.`);
})();
