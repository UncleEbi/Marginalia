// api/pack.js
//
// The public page behind a shared Study Pack link: /p/<token>.
//
// Why this exists: a share link used to be "/?pack=<token>", which is the app shell. Every link
// preview crawler — WhatsApp in particular — reads the <head> of the served HTML and nothing else,
// and the shell's head is the generic app card, so a shared pack previewed as "Marginalia — Reading
// Made Easy" in the group chat. This route renders the pack itself server-side, so the title,
// description and OG tags describe the actual pack, and the pack is readable in a browser with no
// account at all.
//
// It reads the same table as /api/study-pack and nothing else. Two deliberate omissions:
//   - no view counter. This page is fetched by crawlers as well as readers, so counting here would
//     inflate the number; the app-side fetch (/?pack=) still counts the views a human causes.
//   - no rate limit. Campus and carrier NATs put thousands of readers behind one IP, and the 15/min
//     study_pack ceiling would turn a link posted to a WhatsApp group into 429s. What is left is a
//     single indexed equality lookup on a 16-character token.
import { createClient } from '@supabase/supabase-js';
import { supabaseConfig } from './_lib/supabase.js';
import { appOrigin } from './_lib/app-origin.js';
import { isShareToken } from './_lib/share-token.js';

const MAX_TITLE_CHARS = 300;
const MAX_NOTE_CHARS = 2000;
const MAX_QUOTE_CHARS = 1000;
const MAX_TERM_CHARS = 2000;
// What one page view may render. A pack can legitimately hold 2 MB of text; sending all of it to
// every crawler is not worth it, so the page renders a generous slice and points at the app for the
// rest. The app remains the complete reading experience.
const MAX_BODY_CHARS = 60000;
const MAX_NOTES = 200;
const MAX_TERMS = 300;
// Diagrams travel inline as data URIs (the pack format has no upload bucket). One budget for all of
// them keeps a screenshot-heavy pack from turning into a multi-megabyte HTML document.
const MAX_IMAGE_TOTAL = 1200000;
const DATA_IMAGE_PATTERN = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/i;

const NOTE_COLORS = new Set(['amber', 'mint', 'rose']);

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

// Control characters are legal in JSON and illegal in HTML text and in a meta tag: a title carrying
// a newline would split the description attribute, and one carrying U+0000 would truncate the file.
function text(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u2028\u2029]/g, '')
    .slice(0, max);
}

/** One collapsed line, for a <title> or a meta description. */
const oneLine = (value, max) => text(value, max).replace(/\s+/g, ' ').trim();

/**
 * The same shape the app's own sanitizeSharedPackPayload keeps. A pack is written by whoever shared
 * it, and this page is rendered for strangers, so nothing outside the documented fields is read.
 */
function readPayload(raw) {
  const list = (value) => (Array.isArray(value) ? value : []);
  const pages = list(raw && raw.pages).map((page) => list(page).map((item) => {
    if (typeof item === 'string') return { text: item };
    if (!item || typeof item !== 'object') return null;
    const caption = text(item.caption, 1000);
    const src = typeof item.src === 'string' && DATA_IMAGE_PATTERN.test(item.src) ? item.src : '';
    return src ? { caption, src } : (caption ? { text: caption } : null);
  }).filter(Boolean));

  const annotations = list(raw && raw.annotations).slice(0, MAX_NOTES).map((ann) => ({
    quote: text(ann && ann.quoteText, MAX_QUOTE_CHARS),
    note: text(ann && ann.noteText, MAX_NOTE_CHARS),
    color: NOTE_COLORS.has(ann && ann.color) ? ann.color : 'amber'
  })).filter((ann) => ann.quote || ann.note);

  const vocabulary = list(raw && raw.vocabulary).slice(0, MAX_TERMS).map((entry) => ({
    word: text(entry && entry.word, 200).trim(),
    partOfSpeech: text(entry && entry.partOfSpeech, 60).trim(),
    definition: text(entry && entry.definition, MAX_TERM_CHARS).trim()
  })).filter((entry) => entry.word && entry.definition);

  return { pages, annotations, vocabulary };
}

function renderBody(pages) {
  const out = [];
  let used = 0;
  let truncated = false;
  let images = 0;

  for (const page of pages) {
    for (const item of page) {
      if (item.src) {
        if (images + item.src.length > MAX_IMAGE_TOTAL) { truncated = true; continue; }
        images += item.src.length;
        out.push(
          '<figure class="pack-figure">' +
          `<img src="${esc(item.src)}" alt="${esc(item.caption || 'Diagram from the document')}" loading="lazy" />` +
          (item.caption ? `<figcaption>${esc(item.caption)}</figcaption>` : '') +
          '</figure>'
        );
        continue;
      }
      if (used >= MAX_BODY_CHARS) { truncated = true; continue; }
      const chunk = item.text.slice(0, MAX_BODY_CHARS - used);
      used += chunk.length;
      if (!chunk.trim()) continue;
      out.push(`<p class="pack-sentence">${esc(chunk)}</p>`);
    }
  }

  return { html: out.join('\n'), truncated };
}

function renderNotes(annotations) {
  if (!annotations.length) return '';
  return `
    <h2>Margin notes <span class="pack-count">${annotations.length}</span></h2>
    <ul class="pack-notes">
      ${annotations.map((ann) => `
      <li class="pack-note pack-note-${esc(ann.color)}">
        ${ann.quote ? `<blockquote>${esc(ann.quote)}</blockquote>` : ''}
        ${ann.note ? `<p>${esc(ann.note)}</p>` : ''}
      </li>`).join('')}
    </ul>`;
}

function renderTerms(vocabulary) {
  if (!vocabulary.length) return '';
  return `
    <h2>Key terms <span class="pack-count">${vocabulary.length}</span></h2>
    <dl class="pack-terms">
      ${vocabulary.map((entry) => `
      <div class="pack-term">
        <dt>${esc(entry.word)}${entry.partOfSpeech ? ` <span class="pack-pos">${esc(entry.partOfSpeech)}</span>` : ''}</dt>
        <dd>${esc(entry.definition)}</dd>
      </div>`).join('')}
    </dl>`;
}

function page(title, description, canonical, body, {
  documentTitle = title,
  image,
  imageAlt = 'Marginalia — reading made easy'
} = {}) {
  // A pack card is drawn from the pack's own title; the brand image is what every other page uses.
  const ogImage = image || `${new URL(canonical).origin}/icons/og-preview.png`;
  return `<!DOCTYPE html>
<html lang="en" data-theme="parchment">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${esc(documentTitle)}</title>
  <meta name="description" content="${esc(description)}" />
  <link rel="canonical" href="${esc(canonical)}" />
  <meta name="robots" content="noindex, follow" />
  <meta name="theme-color" content="#f7f3eb" />

  <!-- Link previews. WhatsApp, Telegram, Slack and Facebook read only these, and they are why this
       route exists: they describe the shared pack, not the app. -->
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="Marginalia" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:url" content="${esc(canonical)}" />
  <meta property="og:image" content="${esc(ogImage)}" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="${esc(imageAlt)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(title)}" />
  <meta name="twitter:description" content="${esc(description)}" />
  <meta name="twitter:image" content="${esc(ogImage)}" />

  <!-- The tab icon, not just the launcher one: a share link opens a page whose icon should be the
       same mark as the app's. Absolute paths, because /p/<token> is not the site root. -->
  <link rel="icon" href="/favicon.ico" sizes="32x32" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="icon" type="image/png" sizes="32x32" href="/icons/icon-32.png" />
  <link rel="icon" type="image/png" sizes="16x16" href="/icons/icon-16.png" />
  <link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png" />
  <link rel="icon" type="image/png" sizes="512x512" href="/icons/icon-512.png" />
  <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png" />
  <link rel="stylesheet" href="/style.css" />
  <link rel="stylesheet" href="/legal.css" />
  <link rel="stylesheet" href="/pack.css" />
</head>
<body class="legal-body">
  <main class="legal-page pack-page">
${body}
  </main>
</body>
</html>`;
}

/** A dead link and a broken deployment need the same page; only the words differ. */
function errorPage(origin, heading, message) {
  return page(
    `${heading} — Marginalia`,
    message,
    `${origin}/`,
    `<h1>${esc(heading)}</h1>
    <p>${esc(message)}</p>
    <p><a class="legal-back" href="/">← Back to Marginalia</a></p>`
  );
}

const NOT_FOUND = [
  'Study pack not found',
  'This link does not point at a pack. It may have been copied incompletely — share links are long.'
];
const UNAVAILABLE = [
  'Study pack unavailable',
  'Sharing is temporarily unavailable on this deployment. Please try the link again shortly.'
];

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const origin = appOrigin(req);
  // Vercel appends the matched path parameter to the destination as a query string, so the token is
  // already here as ?token=<token> (vercel.json: "/p/:token" -> "/api/pack").
  const token = typeof req.query?.token === 'string' ? req.query.token.trim() : '';

  const send = (status, html) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // A pack is immutable once minted, so a real page can sit at the edge. An error is a momentary
    // statement about this request and must not be cached as though it were the answer.
    res.setHeader('Cache-Control', status === 200
      ? 'public, max-age=300, s-maxage=600'
      : status === 404 ? 'public, max-age=60' : 'no-store');
    // User-written notes: no script, no frames, no forms, and only same-origin styling plus the
    // inline diagram data URIs the pack format carries.
    res.setHeader('Content-Security-Policy',
      "default-src 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
      "base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    res.setHeader('X-Robots-Tag', 'noindex, follow');
    res.status(status);
    return req.method === 'HEAD' ? res.end() : res.send(html);
  };

  if (!isShareToken(token)) return send(404, errorPage(origin, ...NOT_FOUND));

  const { url, key } = supabaseConfig();
  if (!url || !key) return send(503, errorPage(origin, ...UNAVAILABLE));

  const supabase = createClient(url, key);

  let data = null;
  try {
    const result = await supabase
      .from('study_packs')
      .select('doc_title, pack_type, payload, created_at')
      .eq('share_token', token)
      .maybeSingle();
    if (result.error) {
      console.error('Error fetching study pack for its page:', result.error);
      return send(503, errorPage(origin, ...UNAVAILABLE));
    }
    data = result.data;
  } catch (err) {
    console.error('Error fetching study pack for its page:', err);
    return send(503, errorPage(origin, ...UNAVAILABLE));
  }

  if (!data) return send(404, errorPage(origin, ...NOT_FOUND));

  return send(200, buildPackPage(origin, token, data));
}

/**
 * The 200 page for one pack. Exported so the escaping and the preview tags can be tested against a
 * hostile payload without a live database.
 */
export function buildPackPage(origin, token, data) {
  const title = oneLine(data.doc_title, MAX_TITLE_CHARS) || 'Shared study pack';
  const payload = readPayload(data.payload);
  const empty = payload.pages.every((page) => page.length === 0);
  const { html: bodyHtml, truncated } = renderBody(payload.pages);

  const noteLabel = payload.annotations.length
    ? `${payload.annotations.length} margin note${payload.annotations.length === 1 ? '' : 's'}` : '';
  const termLabel = payload.vocabulary.length
    ? `${payload.vocabulary.length} key term${payload.vocabulary.length === 1 ? '' : 's'}` : '';
  const summaryBits = [noteLabel, termLabel].filter(Boolean).join(' and ');
  const metaLine = [
    `${payload.pages.length} page${payload.pages.length === 1 ? '' : 's'}`,
    noteLabel,
    termLabel
  ].filter(Boolean).join(' · ');
  const description = oneLine(
    summaryBits
      ? `"${title}" — a shared study pack with ${summaryBits}. Read it free in your browser, no account needed.`
      : `"${title}" — a shared study pack from Marginalia. Read it free in your browser, no account needed.`,
    300
  );

  const canonical = `${origin}/p/${token}`;
  const openInApp = `/?pack=${encodeURIComponent(token)}`;

  const body = `
    <a class="legal-back" href="/">← Marginalia</a>
    <p class="pack-eyebrow">Shared study pack</p>
    <h1>${esc(title)}</h1>
    <p class="legal-meta">${esc(metaLine)}</p>

    <p class="pack-actions">
      <a class="pack-cta" href="${esc(openInApp)}">Listen &amp; highlight in Marginalia</a>
    </p>

    <hr class="legal-rule" />

    ${empty
      ? '<p class="pack-empty">This pack has no readable text. Open it in Marginalia to see the original document.</p>'
      : `<article class="pack-text">\n${bodyHtml}\n</article>`}
    ${truncated ? '<p class="pack-empty">This pack is longer than one page. <a href="' + esc(openInApp) + '">Open it in Marginalia</a> to read the rest with audio and word-by-word tracking.</p>' : ''}

    ${renderNotes(payload.annotations)}
    ${renderTerms(payload.vocabulary)}

    <hr class="legal-rule" />
    <p class="pack-footer">
      Shared from <a href="/">Marginalia</a> — read PDFs and articles with word-by-word tracking,
      lock-screen audio and AI summaries. <a href="/">Start reading free</a>.
    </p>`;

  return page(title, description, canonical, body, {
    documentTitle: `${title} — Marginalia`,
    image: `${canonical}/og.png`,
    imageAlt: `Shared study pack: ${title}`
  });
}
