// api/_lib/share-token.js
//
// One definition of a share token for the three routes that handle them: /api/study-pack mints one,
// /api/pack renders it, /api/pack-image draws its card. If those drifted apart, links that were
// already handed out in a group chat would stop resolving, so the shape lives in one place.
//
// 12 random bytes as base64url, which is 16 characters. Anything else is not a token this service
// issued and is refused before it becomes a database lookup.
export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function isShareToken(value) {
  return typeof value === 'string' && SHARE_TOKEN_PATTERN.test(value);
}
