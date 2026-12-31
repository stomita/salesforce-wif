import { acquire, check, WifError } from './providers.js'

export function domain(host) {
  check(typeof host === 'string' && /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.my\.salesforce\.com\/?$/i.test(host),
    'Use an HTTPS My Domain URL without path, port or query.')
  return new URL(host).origin
}

async function send(host, path, options) {
  try {
    return await fetch(domain(host) + path, { ...options, redirect: 'error', signal: AbortSignal.timeout(30000) })
  } catch {
    throw new WifError('Salesforce request failed. Check My Domain and connectivity.')
  }
}

async function json(res) {
  try { return await res.json() } catch { throw new WifError('Invalid JSON response from Salesforce.') }
}

const rest = (host, token, path) => send(host, '/services/data/v68.0/' + path,
  { headers: { Authorization: 'Bearer ' + token } })

// Do not initiate a new login on timeout, permission errors or arbitrary HTTP 401s.
export async function invalidSession(host, token) {
  const res = await rest(host, token, 'sobjects/')
  if (res.ok) {
    await res.body?.cancel()
    return false
  }
  if (res.status === 401 && (await json(res))?.[0]?.errorCode === 'INVALID_SESSION_ID') return true
  throw new WifError('Could not confirm Salesforce session status. No new token was requested.')
}

export async function revoke(host, token) {
  const res = await send(host, '/services/oauth2/revoke', {
    method: 'POST', body: new URLSearchParams({ token }),
  })
  if (res.status === 200) return
  if (res.status === 400 && await invalidSession(host, token)) return
  throw new WifError('Salesforce did not confirm revocation.')
}

function identity(data) {
  const [orgId, userId] = String(data.id).split('/').slice(-2)
  check(/^00D[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/.test(orgId) &&
    /^005[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/.test(userId), 'Missing Salesforce identity.')
  return { orgId, userId }
}

export const sameId = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  a.slice(0, 15) === b.slice(0, 15)

export async function exchange(settings, save) {
  const { host, clientId } = settings
  domain(host)
  check(typeof clientId === 'string' && clientId.trim(), 'Missing client ID.')
  const { token } = await acquire(settings)
  const start = Date.now()
  const res = await send(host, '/services/oauth2/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId,
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
      subject_token: token,
    }),
  })
  if (!res.ok) {
    // Error codes such as invalid_app_access tell an administrator where to look. Other text could echo input.
    const code = (await res.json().catch(() => null))?.error
    throw new WifError('Salesforce rejected token exchange (HTTP ' + res.status + ')' +
      (typeof code === 'string' && /^[a-z_]{1,50}$/.test(code) ? ': ' + code : '') + '. Check the app and WIF settings in Salesforce.')
  }
  const data = await json(res)
  const accessToken = data?.access_token
  check(typeof accessToken === 'string' && accessToken.length, 'Missing Salesforce access token.')
  try {
    const { orgId, userId } = identity(data)
    const user = await rest(host, accessToken, 'sobjects/User/' + userId + '?fields=Id,Username')
    check(user.ok, 'Cannot read the mapped Salesforce user.')
    const { Id, Username: username } = await json(user)
    check(sameId(userId, Id) && typeof username === 'string' && /^[^\s/\\!]+@[^\s/\\!]+$/.test(username),
      'Salesforce user identity mismatch.')
    let renewAt = null
    if (data.expires_in != null) {
      const seconds = Number(data.expires_in)
      check(Number.isSafeInteger(seconds) && seconds > 0 && seconds < 2 ** 31, 'Invalid expires_in.')
      renewAt = start + seconds * 1000 - Math.min(60000, seconds * 200)
    }
    return await save({ username, orgId, userId, accessToken }, renewAt)
  } catch (e) {
    try { await revoke(host, accessToken) } catch {
      throw new WifError('Login failed and revocation was not confirmed. Check active Salesforce sessions.')
    }
    throw e
  }
}
