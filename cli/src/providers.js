import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'

const runFile = promisify(execFile)
export const providers = ['github', 'gcp', 'aws', 'command']

// Only errors we construct from fixed messages may cross the CLI boundary.
export class WifError extends Error {}
export function check(ok, reason) {
  if (!ok) throw new WifError(reason)
}

export function sourceOptions(flags) {
  const { provider, audience } = flags
  const command = flags['token-command']
  const account = flags['impersonate-service-account']
  check(providers.includes(provider), 'Unknown provider.')
  check(typeof audience === 'string' && audience.trim() && audience.length <= 255 &&
    !/[\x00-\x1f]/.test(audience), 'Expected a nonempty audience of up to 255 characters.')
  check(provider === 'command' ? typeof command === 'string' && isAbsolute(command) : command === undefined,
    'Use --token-command with an absolute executable path for provider command only.')
  check(account === undefined || (provider === 'gcp' && /^[\w.-]+@[\w.-]+\.gserviceaccount\.com$/.test(account)),
    'Use --impersonate-service-account with a Google service account and provider gcp only.')
  return { provider, audience, 'token-command': command, 'impersonate-service-account': account }
}

async function execute(file, args, audience) {
  const env = { ...process.env, WIF_AUDIENCE: audience }
  delete env.SF_ACCESS_TOKEN
  delete env.SFDX_ACCESS_TOKEN
  delete env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  const { stdout } = await runFile(file, args, {
    env, shell: false, timeout: 30000, maxBuffer: 65536, windowsHide: true,
  })
  return stdout.trim()
}

async function request(options, http) {
  const { provider, audience, 'token-command': command, 'impersonate-service-account': account } = options
  if (provider === 'command') return execute(command, [], audience)
  if (provider === 'aws') {
    return execute('aws', ['sts', 'get-web-identity-token', '--audience', audience,
      '--signing-algorithm', 'RS256', '--query', 'WebIdentityToken', '--output', 'text', '--no-cli-pager'], audience)
  }
  if (account) {
    // The API needs only the OpenID token creator role; gcloud's own impersonation also needs access token rights.
    const bearer = await execute('gcloud', ['auth', 'print-access-token', '--quiet'], audience)
    const res = await http('https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' + account + ':generateIdToken', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
      body: JSON.stringify({ audience }),
    })
    check(res.ok, 'ID token request rejected by Google Cloud (HTTP ' + res.status + '). Check the service account and roles/iam.serviceAccountOpenIdTokenCreator.')
    return (await res.json()).token
  }
  const github = provider === 'github'
  const { ACTIONS_ID_TOKEN_REQUEST_TOKEN: bearer, ACTIONS_ID_TOKEN_REQUEST_URL: endpoint } = process.env
  if (github) check(bearer && endpoint, 'GitHub OIDC unavailable. Check id-token: write.')
  const url = new URL(github ? endpoint :
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity')
  if (github) check(url.protocol === 'https:' && !url.username && !url.password &&
    url.hostname.endsWith('.actions.githubusercontent.com'), 'Unexpected GitHub Actions OIDC endpoint.')
  url.searchParams.set('audience', audience)
  const res = await http(url, {
    headers: github ? { Authorization: 'Bearer ' + bearer } : { 'Metadata-Flavor': 'Google' },
    redirect: 'error', signal: AbortSignal.timeout(github ? 15000 : 4000),
  })
  check(res.ok, 'ID token request rejected by the provider.')
  return github ? (await res.json()).value : (await res.text()).trim()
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
  check(!['crit','jku','jwk','x5u','x5c','b64'].some(k => Object.hasOwn(header, k)),
    'Unsupported JWT header parameter.')
  const { iss, sub, aud, iat, exp, nbf } = claims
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

export async function acquire(flags, http = fetch) {
  const options = sourceOptions(flags)
  let token
  try {
    token = await request(options, http)
  } catch (e) {
    if (e instanceof WifError) throw e
    throw new WifError('Unable to obtain an ID token from ' + options.provider + '. Check the provider and runtime permissions.')
  }
  return { token, claims: inspect(token, options.audience) }
}
