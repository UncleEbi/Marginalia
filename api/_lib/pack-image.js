// api/_lib/pack-image.js
//
// Draws the 1200x630 preview card for one shared Study Pack.
//
// The card has to be a PNG (WhatsApp, Telegram and Facebook do not render SVG for og:image) and the
// deployment has no native image stack, so it is drawn with pureimage — a pure-JS canvas with an
// opentype.js text engine — over a font embedded in the bundle. Nothing here touches the network or
// the filesystem except writing that font to the temp dir once per instance.
//
// Everything is derived from the pack title alone, so the same pack always produces the same card:
// the accent colour is hashed from it, and the type is sized to fit it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { OG_FONT_BASE64 } from './og-font.js';

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

const FONT_FAMILY = 'MarginaliaOG';
const INK = '#0b1120';        // manifest background / dark --bg-main
const PAPER = '#f8fafc';      // title
const MUTED = '#94a3b8';      // secondary type
const HAIRLINE = '#1e293b';

// One accent per pack, drawn from the app's own palette so a shared card still looks like Marginalia.
const ACCENTS = ['#38bdf8', '#10b981', '#facc15', '#e11d48', '#a78bfa', '#fb923c'];

const PADDING = 84;
const TITLE_MAX_WIDTH = 760;
// Type sizes are given in CSS pixels and converted: the canvas font parser reads "<n>pt <family>"
// and treats one point as 4/3 px, so a pt value is the px size it draws.
const TITLE_SIZES = [68, 56, 46, 38];
const TITLE_MAX_LINES = 3;
const pt = (px) => `${Math.round(px / (4 / 3))}pt ${FONT_FAMILY}`;

let fontReady = null;

/** Writes the embedded font once per instance and registers it with the canvas. */
async function loadFont(PImage) {
  if (fontReady) return fontReady;

  fontReady = (async () => {
    const file = path.join(os.tmpdir(), 'marginalia-og.ttf');
    if (!fs.existsSync(file) || fs.statSync(file).size === 0) {
      fs.writeFileSync(file, Buffer.from(OG_FONT_BASE64, 'base64'));
    }
    PImage.registerFont(file, FONT_FAMILY).loadSync();
  })();

  try {
    await fontReady;
  } catch (err) {
    fontReady = null;
    throw err;
  }
  return fontReady;
}

function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** Blend two colours; `amount` is how much of `hex` ends up in the result. */
function mix(hex, background, amount) {
  const a = hexToRgb(hex);
  const b = hexToRgb(background);
  const channel = (i) => Math.round(b[i] + (a[i] - b[i]) * amount);
  return `rgb(${channel(0)},${channel(1)},${channel(2)})`;
}

/** Stable, cheap hash of the title: the accent must not change between two fetches of one card. */
function accentFor(title) {
  let hash = 2166136261;
  for (let i = 0; i < title.length; i += 1) {
    hash ^= title.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ACCENTS[Math.abs(hash) % ACCENTS.length];
}

// Titles arrive as arbitrary user text, and the embedded font only carries ASCII text plus the four
// marks below. Anything else would draw as a blank hole, so it is folded to the nearest ASCII form
// first and dropped if there is none. (og:title still carries the title exactly as written.)
function cleanTitle(value) {
  const text = String(value || '')
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[^\x20-\x7e]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return 'Shared study pack';
  return text.length > 300 ? `${text.slice(0, 299).trimEnd()}...` : text;
}

/** Greedy word wrap at a given size. Returns [] when a single word cannot fit. */
function wrap(ctx, text, size, maxWidth) {
  ctx.font = pt(size);
  const words = text.split(' ');
  const lines = [];
  let line = '';

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    // A single word wider than the card (a URL, a long chemical name) is cut rather than allowed
    // to run off the edge.
    if (ctx.measureText(line).width > maxWidth) {
      while (line.length > 1 && ctx.measureText(`${line}...`).width > maxWidth) {
        line = line.slice(0, -1);
      }
      lines.push(`${line}...`);
      line = '';
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** The largest size at which the title fits in TITLE_MAX_LINES, and its lines. */
function layoutTitle(ctx, title) {
  let lines = wrap(ctx, title, TITLE_SIZES[TITLE_SIZES.length - 1], TITLE_MAX_WIDTH);
  let size = TITLE_SIZES[TITLE_SIZES.length - 1];

  for (const candidate of TITLE_SIZES) {
    const attempt = wrap(ctx, title, candidate, TITLE_MAX_WIDTH);
    if (attempt.length <= TITLE_MAX_LINES) return { size: candidate, lines: attempt };
    size = candidate;
    lines = attempt;
  }

  // Long title: keep the first three lines and mark the cut.
  const kept = lines.slice(0, TITLE_MAX_LINES);
  kept[kept.length - 1] = kept[kept.length - 1].replace(/\.{0,3}$/, '...');
  return { size, lines: kept };
}

/** The brand mark (play triangle over two rules) at any size, in one colour. */
function drawMark(ctx, x, y, size, color) {
  const k = size / 512;
  ctx.fillStyle = color;
  // triangle
  ctx.beginPath();
  ctx.moveTo(x + 91 * k, y + 150 * k);
  ctx.lineTo(x + 91 * k, y + 254 * k);
  ctx.lineTo(x + 197 * k, y + 202 * k);
  ctx.closePath();
  ctx.fill();
  // rules
  ctx.fillRect(x + 91 * k, y + 290 * k, 330 * k, 36 * k);
  ctx.fillRect(x + 91 * k, y + 366 * k, 330 * k, 36 * k);
}

/**
 * Render the card. Throws on anything unexpected — the caller falls back to the brand image.
 * @returns {Promise<Buffer>} PNG bytes
 */
export async function renderPackImage(title, { origin = '' } = {}) {
  const { default: PImage } = await import('pureimage');
  await loadFont(PImage);

  const heading = cleanTitle(title);
  const accent = accentFor(heading);

  const img = PImage.make(OG_WIDTH, OG_HEIGHT);
  const ctx = img.getContext('2d');

  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, OG_WIDTH, OG_HEIGHT);

  // A watermark of the mark, bled off the right edge, tinted from the pack's own accent.
  drawMark(ctx, 880, 250, 300, mix(accent, INK, 0.16));

  // Brand row.
  drawMark(ctx, PADDING, 62, 52, accent);
  ctx.font = pt(30);
  ctx.fillStyle = PAPER;
  ctx.fillText('Marginalia', PADDING + 74, 104);

  // Eyebrow + rule.
  ctx.fillStyle = accent;
  ctx.fillRect(PADDING, 186, 64, 4);
  ctx.font = pt(21);
  ctx.fillStyle = MUTED;
  ctx.fillText('SHARED STUDY PACK', PADDING, 240);

  // Title, vertically centred in the space between the eyebrow and the footer rule.
  const { size, lines } = layoutTitle(ctx, heading);
  ctx.font = pt(size);
  ctx.fillStyle = PAPER;
  const lineHeight = Math.round(size * 1.16);
  // Anchor the last line rather than the first: a long title grows upward into the gap under the
  // eyebrow instead of pushing into the footer rule.
  let baseline = 500 - (lines.length - 1) * lineHeight;
  for (const line of lines) {
    ctx.fillText(line, PADDING, baseline);
    baseline += lineHeight;
  }

  // Footer.
  ctx.fillStyle = HAIRLINE;
  ctx.fillRect(PADDING, 528, OG_WIDTH - PADDING * 2, 1);
  ctx.font = pt(24);
  ctx.fillStyle = MUTED;
  ctx.fillText('Read it free - no account needed', PADDING, 580);

  if (origin) {
    const host = origin.replace(/^https?:\/\//, '');
    const width = ctx.measureText(host).width;
    ctx.fillStyle = MUTED;
    ctx.fillText(host, OG_WIDTH - PADDING - width, 580);
  }

  const stream = new PassThrough();
  const chunks = [];
  stream.on('data', (chunk) => chunks.push(chunk));
  const finished = new Promise((resolve, reject) => {
    stream.on('end', resolve);
    stream.on('error', reject);
  });
  await PImage.encodePNGToStream(img, stream);
  await finished;

  const png = Buffer.concat(chunks);
  if (!png.length) throw new Error('renderer produced an empty image');
  return png;
}
