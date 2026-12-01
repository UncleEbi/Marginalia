// og-preview.png (1200x630): the same mark as the icons, from artifacts/gen/mark.cjs, above the
// shipped Marginalia wordmark. Sizing comes from the mark's true ink box (INK), so the art here can
// never drift from the app icon, favicon or splash screens.
const sharp = require('sharp');
const path = require('path');
const { markSvgSized, aspect, BG } = require('./mark.cjs');

const ICONS = path.join(__dirname, '..', '..', 'public', 'icons');

(async () => {
  const W = 1200, H = 630;
  const MARK_W = 340;
  const markH = Math.round(MARK_W * aspect);
  const WORD_H = 104;
  const GAP = 46;

  const mark = await sharp(Buffer.from(markSvgSized(MARK_W, markH, MARK_W))).png().toBuffer();

  const wordRaw = path.join(__dirname, 'wordmark.png');
  const wordMeta = await sharp(wordRaw).metadata();
  const wordW = Math.round((wordMeta.width / wordMeta.height) * WORD_H);
  const word = await sharp(wordRaw).resize(wordW, WORD_H, { kernel: 'lanczos3' }).png().toBuffer();

  const groupH = markH + GAP + WORD_H;
  const top = Math.round((H - groupH) / 2);

  await sharp({ create: { width: W, height: H, channels: 4, background: BG } })
    .composite([
      { input: mark, left: Math.round((W - MARK_W) / 2), top },
      { input: word, left: Math.round((W - wordW) / 2), top: top + markH + GAP },
    ])
    .png({ compressionLevel: 9 })
    .toFile(path.join(ICONS, 'og-preview.png'));

  const meta = await sharp(path.join(ICONS, 'og-preview.png')).metadata();
  console.log(`og-preview.png ${meta.width}x${meta.height}, mark ${MARK_W}x${markH} (aspect ${aspect.toFixed(4)}), wordmark ${wordW}x${WORD_H}`);
})();
