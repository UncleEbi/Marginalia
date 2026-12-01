// The Marginalia mark, exactly as drawn — one definition for every asset.
//
// The mark is the IconaMoon "Media / Playlist" glyph: a stroked play triangle on the top rule, a
// plain middle rule, and a yellow bottom rule, all on a 24-unit grid with 2-unit round-capped
// strokes. These four path strings are the whole artwork; nothing here is an approximation, and
// the icons, favicon and splash screens all render from this file so their proportions cannot drift
// apart again. Change the drawing here, then run:
//
//   node artifacts/gen/build-brand.cjs
const BG = '#0b1120';      // manifest background / theme colour
const BLUE = '#38bdf8';    // the app's accent
const YELLOW = '#facc15';  // the app's highlight

const STROKE = 2;
const TRIANGLE = 'M6 6L3 7.73205L3 4.26795L6 6Z';
const RULE_TOP = 'M10 6L21 6';
const RULE_MID = 'M3 12L21 12';
const RULE_BOTTOM = 'M3 18L21 18';

// The glyph's ink box, stroke included: the rules' round caps reach 1 unit past their ends, and the
// triangle's round join reaches 1 unit above its top vertex. Everything is laid out from this box, so
// the mark sits optically centred instead of drifting on the glyph's 24-unit grid.
const INK = {
  x: 2,                                  // 3 - stroke/2
  y: 4.26795 - STROKE / 2,               // 3.26795
  w: 20,                                 // 22 - 2
  h: 19 - (4.26795 - STROKE / 2)         // 18 + stroke/2 - 3.26795 = 15.73205
};

/** The four strokes, scaled by `s` and placed at (tx, ty) in the target's user units. */
function markGroup(s, tx, ty) {
  const common = `fill="none" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"`;
  return `<g transform="translate(${tx.toFixed(4)} ${ty.toFixed(4)}) scale(${s.toFixed(6)})">
    <g stroke="${BLUE}" ${common}>
      <path d="${TRIANGLE}"/>
      <path d="${RULE_TOP}"/>
      <path d="${RULE_MID}"/>
    </g>
    <path d="${RULE_BOTTOM}" stroke="${YELLOW}" ${common}/>
  </g>`;
}

/**
 * A square SVG with the mark centred, given the width the mark's ink should occupy.
 * `inkWidth` is the single sizing knob; height follows from the glyph (INK.h / INK.w).
 */
function markSvg(size, { inkWidth = size * 0.62, background = BG } = {}) {
  const s = inkWidth / INK.w;
  const tx = (size - inkWidth) / 2 - INK.x * s;
  const ty = (size - INK.h * s) / 2 - INK.y * s;
  const bg = background ? `<rect width="${size}" height="${size}" fill="${background}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Marginalia">${bg}${markGroup(s, tx, ty)}</svg>`;
}

/** The mark alone, sized for a slot `inkWidth` wide and `inkWidth * aspect` tall (splash screens). */
function markSvgSized(width, height, inkWidth, background = null) {
  const s = inkWidth / INK.w;
  const tx = (width - inkWidth) / 2 - INK.x * s;
  const ty = (height - INK.h * s) / 2 - INK.y * s;
  const bg = background ? `<rect width="${width}" height="${height}" fill="${background}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${bg}${markGroup(s, tx, ty)}</svg>`;
}

module.exports = {
  BG, BLUE, YELLOW, STROKE, TRIANGLE, RULE_TOP, RULE_MID, RULE_BOTTOM, INK,
  markSvg, markSvgSized, aspect: INK.h / INK.w
};
