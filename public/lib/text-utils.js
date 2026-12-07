// public/lib/text-utils.js
//
// Pure text helpers extracted from app.js so they can be imported and tested directly instead of
// being scraped out of a 10k-line classic script. Nothing here touches the DOM, IndexedDB or globals.
//
// The classic app.js keeps thin wrappers with the same names that delegate to this module at load
// time, so every existing call site (and the browser's global scope) keeps working unchanged.

// --- MOJIBAKE REPAIR ---
// A UTF-8 file that declares (or is guessed to be) windows-1252 shows every smart quote, dash and
// accent as noise: "donâ€™t" instead of "don’t", "Ã©" instead of "é". Repairing happens in two layers:
// re-reading the bytes as UTF-8 when they round-trip cleanly, and otherwise a fixed table.

// Replacement table for damage a byte round-trip cannot undo. Three-character sequences must come
// first: a bare "â€" would otherwise swallow the prefix of "â€“" (en dash) and "â€”" (em dash).
// Right quotes lose their third byte because 0x9D is undefined in cp1252, hence the bare "â€".
export function cleanMojibake(text) {
  if (!text || !/Ã|Â|â€/.test(text)) return text;
  return text
    .replace(/â€™/g, '’')
    .replace(/â€˜/g, '‘')
    .replace(/â€œ/g, '“')
    .replace(/â€\u009D/g, '”')
    .replace(/â€“/g, '–')
    .replace(/â€”/g, '—')
    .replace(/â€¦/g, '…')
    .replace(/â€¢/g, '•')
    .replace(/â€‹/g, '')
    .replace(/â€/g, '”')
    .replace(/\u00C2\u00A0/g, ' ')            // "Â" plus no-break space was one no-break space
    .replace(/\u00C2(?=[\s.,;:!?)\]])/g, '')  // stray "Â" in front of spacing or punctuation
    .replace(/[\u0080-\u009F]/g, '');        // undefined cp1252 bytes, e.g. the lost 0x9D
}

const CP1252_TO_BYTE = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87,
  'ˆ': 0x88, '‰': 0x89, 'Š': 0x8A, '‹': 0x8B, 'Œ': 0x8C, 'Ž': 0x8E, '‘': 0x91,
  '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98,
  '™': 0x99, 'š': 0x9A, '›': 0x9B, 'œ': 0x9C, 'ž': 0x9E, 'Ÿ': 0x9F
};

// Rebuilds the bytes behind a wrong decode and reads them back as UTF-8, which repairs what a fixed
// table cannot cover ("Ã©" -> "é", "Â£" -> "£"). Falls back to the table when the text mixes
// encodings, so a genuine "Ã" or "Â" in the original is never destroyed.
export function repairMojibake(text) {
  if (!text || !/Ã|Â|â€/.test(text)) return text;

  const bytes = new Uint8Array(text.length);
  let length = 0;
  for (const ch of text) {
    const byte = CP1252_TO_BYTE[ch] !== undefined ? CP1252_TO_BYTE[ch] : ch.codePointAt(0);
    if (byte > 0xFF) { length = -1; break; }
    bytes[length++] = byte;
  }

  if (length > 0) {
    try {
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length));
      if (!decoded.includes('\uFFFD') && !/Ã|Â|â€/.test(decoded)) return decoded;
    } catch { /* mixed encodings: use the replacement table instead */ }
  }
  return cleanMojibake(text);
}

// Decodes bytes explicitly as UTF-8, which is what EPUB, DOCX, HTML and text files are supposed to
// be. Only bytes that are not valid UTF-8 fall back to latin1, and text that still looks like a
// UTF-8 file mislabeled as windows-1252 is repaired here before the reader ever sees it.
export function decodeTextRobustly(uint8) {
  let raw = new TextDecoder('utf-8').decode(uint8);
  if (raw.includes('\uFFFD')) {
    try {
      const asLatin1 = new TextDecoder('latin1').decode(uint8);
      // C1 control characters mean the bytes were binary noise, not latin1 text
      if (!/[\u0080-\u009F]/.test(asLatin1)) raw = asLatin1;
    } catch { /* keep the UTF-8 decode */ }
  }
  return repairMojibake(raw);
}

export function splitIntoSentences(text) {
  if (!text || !text.trim()) return [];

  // Undo UTF-8 text that was decoded as windows-1252/latin1 before it is stored per sentence
  text = repairMojibake(text);

  // --- Clean raw HTML/XML entities here before splitting ---
  text = text
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    try {
      const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
      const segments = Array.from(segmenter.segment(text));
      return segments.map(s => s.segment.replace(/\s+/g, ' ').trim()).filter(s => s.length > 0);
    } catch { /* fall through to the regex splitter */ }
  }
  const matches = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [text];
  return matches.map(s => s.replace(/\s+/g, ' ').trim()).filter(s => s.length > 0);
}

// Expose the module to the classic app.js. Both this module and app.js are deferred and execute in
// document order (this file first), so the assignment is in place before app.js runs its startup.
if (typeof window !== 'undefined') {
  window.MarginaliaText = {
    cleanMojibake,
    repairMojibake,
    decodeTextRobustly,
    splitIntoSentences,
    repairSavedPages
  };
}
// Documents imported before the mojibake fix were saved with the damage already in their sentences,
// so the library repairs them again when one is reopened instead of asking the reader to re-import.
export function repairSavedPages(pages) {
  if (!Array.isArray(pages)) return pages;
  return pages.map(page => (Array.isArray(page) ? page.map(block => {
    if (typeof block === 'string') return repairMojibake(block);
    if (block && typeof block === 'object') {
      if (typeof block.text === 'string') return { ...block, text: repairMojibake(block.text) };
      if (typeof block.caption === 'string') return { ...block, caption: repairMojibake(block.caption) };
    }
    return block;
  }) : page));
}
