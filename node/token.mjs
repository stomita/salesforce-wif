// Only errors we construct from fixed messages may cross the CLI boundary.
export class WifError extends Error {}
export function check(ok, reason) {
  if (!ok) throw new WifError(reason)
}

function decode(part) {
  try {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(part, 'base64url'))
    const value = JSON.parse(raw)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch { /* Never include the input or a parser error. */ }
  throw new WifError('Invalid JWT header or payload.')
}

// Preflight only. The Salesforce handler verifies signatures, issuer trust and policy.
export function inspect(token, audience, now = Math.floor(Date.now() / 1000)) {
  check(typeof token === 'string' && token.length <= 16384, 'Missing or oversized ID token.')
  const parts = token.split('.')
  check(parts.length === 3 && parts.every(p => /^[A-Za-z0-9_-]+$/.test(p) && p.length % 4 !== 1),
    'Expected one compact signed JWT.')
  const { alg, kid, ...header } = decode(parts[0])
  const claims = decode(parts[1])
  check(alg === 'RS256', 'ID token must use RS256.')
  check(!Object.hasOwn(header, 'crit'), 'Unsupported JWT header parameter.')
  const { iss, sub, iat, exp, nbf } = claims
  // Issuers can write one audience as a string or as an array.
  const aud = Array.isArray(claims.aud) && claims.aud.length === 1 ? claims.aud[0] : claims.aud
  for (const [key, value] of Object.entries({ kid, iss, sub, aud })) {
    check(typeof value === 'string' && value.trim() && value.length <= 255,
      'Expected ' + key + ' to be a nonempty string of up to 255 characters.')
  }
  check(aud === audience, 'ID token aud does not match --audience.')
  for (const [key, value] of Object.entries({ iat, exp, nbf })) {
    if (key === 'nbf' && value === undefined) continue
    check(Number.isSafeInteger(value), 'Expected ' + key + ' in integer Unix seconds.')
  }
  check(exp > now, 'ID token exp has elapsed.')
  check(iat <= now + 60, 'ID token iat is too far in the future.')
  check(nbf === undefined || nbf <= now + 60, 'ID token nbf is too far in the future.')
  return { alg, kid, iss, sub, aud, iat, exp, nbf }
}
