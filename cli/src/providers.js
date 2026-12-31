import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import { awsIdToken } from 'salesforce-wif-node/aws.mjs'
import { googleIdToken } from 'salesforce-wif-node/google.mjs'
import { WifError, check, inspect } from 'salesforce-wif-node/token.mjs'
export { WifError, check, inspect }

const runFile = promisify(execFile)
export const providers = ['github', 'gcp', 'aws', 'command']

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
  if (provider === 'aws') return awsIdToken(audience)
  if (provider === 'gcp') return googleIdToken(audience, account)
  const { ACTIONS_ID_TOKEN_REQUEST_TOKEN: bearer, ACTIONS_ID_TOKEN_REQUEST_URL: endpoint } = process.env
  check(bearer && endpoint, 'GitHub OIDC unavailable. Check id-token: write.')
  const url = new URL(endpoint)
  check(url.protocol === 'https:' && !url.username && !url.password &&
    url.hostname.endsWith('.actions.githubusercontent.com'), 'Unexpected GitHub Actions OIDC endpoint.')
  url.searchParams.set('audience', audience)
  const res = await http(url, {
    headers: { Authorization: 'Bearer ' + bearer },
    redirect: 'error', signal: AbortSignal.timeout(15000),
  })
  check(res.ok, 'ID token request rejected by the provider.')
  return (await res.json()).value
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
