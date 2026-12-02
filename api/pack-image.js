// api/pack-image.js
//
// The per-pack link preview image: /p/<token>/og.png
//
// One shared card for every pack made every share look identical in a chat. This route draws a card
// from the pack's own title, so the preview is recognisable before anyone opens it.
//
// Failure is never an error the reader sees: if the pack is missing, the database is unreachable or
// the renderer throws, the response is a redirect to the static brand image, which is what every
// share used before this route existed.
import { createClient } from '@supabase/supabase-js';
import { supabaseConfig } from './_lib/supabase.js';
import { appOrigin } from './_lib/app-origin.js';
import { renderPackImage } from './_lib/pack-image.js';
import { isShareToken } from './_lib/share-token.js';

const FALLBACK_PATH = '/icons/og-preview.png';

function fallback(res, origin) {
  // Short cache: this is a degraded answer, not the truth about the pack.
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.setHeader('X-Robots-Tag', 'noindex');
  return res.redirect(302, `${origin}${FALLBACK_PATH}`);
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const origin = appOrigin(req);
  const token = typeof req.query?.token === 'string' ? req.query.token.trim() : '';

  if (!isShareToken(token)) return fallback(res, origin);

  let title = '';
  try {
    const { url, key } = supabaseConfig();
    if (!url || !key) return fallback(res, origin);

    const supabase = createClient(url, key);
    const { data, error } = await supabase
      .from('study_packs')
      .select('doc_title')
      .eq('share_token', token)
      .maybeSingle();

    if (error) {
      console.error('Error fetching study pack title for its preview image:', error);
      return fallback(res, origin);
    }
    if (!data) return fallback(res, origin);
    title = data.doc_title;
  } catch (err) {
    console.error('Error fetching study pack title for its preview image:', err);
    return fallback(res, origin);
  }

  let png;
  try {
    png = await renderPackImage(title, { origin });
  } catch (err) {
    console.error('Error rendering study pack preview image:', err);
    return fallback(res, origin);
  }

  res.setHeader('Content-Type', 'image/png');
  // A card is derived from a title that cannot change after a pack is minted, so it can be cached
  // hard — that also keeps a link posted in a large group chat from re-rendering per fetch.
  res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.status(200);
  return req.method === 'HEAD' ? res.end() : res.send(png);
}
