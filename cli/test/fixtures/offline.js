// Preloaded only by a disposable sf subprocess. No outbound sockets or real orgs.
import { createRequire } from 'node:module'
import { appendFileSync, readFileSync, realpathSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { Socket } from 'node:net'
import { join } from 'node:path'

const env = process.env
if (env.WIF_TEST_HOME !== env.HOME || !env.HOME.includes('wif-test-')) throw Error('Test HOME required.')
Socket.prototype.connect = () => { throw Error('Network disabled.') }
const events = join(env.HOME, 'events')
const event = type => appendFileSync(events, type + '\n')
const sf = createRequire(realpathSync(process.argv[1] || env.TEST_SF_BIN))('@salesforce/core')
const org = '00D' + '0'.repeat(12)
const user = '005' + '0'.repeat(11) + (env.CHANGED ? '2' : '1')
const username = 'work@example.invalid'
const fake = n => org + '!dummy-session-' + n
const jwt = () => {
  const now = Math.floor(Date.now() / 1000)
  const encode = o => Buffer.from(JSON.stringify(o)).toString('base64url')
  return [encode({ alg: 'RS256', kid: 'test' }),
    encode({ iss: 'https://issuer.invalid', sub: 'test-job', aud: 'dev', iat: now,
      exp: now + 120, private: 'hidden-claim' }), 'ZHVtbXk'].join('.')
}
sf.Connection.prototype.retrieveMaxApiVersion = async () => '68.0'
sf.Connection.prototype.query = async function (soql) {
  if (env.TEST_JOB && soql.includes('SELECT Id, Username FROM User WHERE Id =')) {
    event('query')
    if (env.FAIL_QUERY) throw Error('private query failure')
    return { records: [{ Username: username, Id: user + 'AAA' }], done: true, totalSize: 1 }
  }
  if (soql === 'SELECT Id FROM User') event(this.accessToken === fake(env.EXPECT) ? 'query-ok' : 'query-wrong-session')
  return { records: [], done: true, totalSize: 0 }
}
globalThis.fetch = async (input, options) => {
  const url = new URL(input)
  const { body, headers } = options
  if (options.redirect !== 'error') throw Error('Unsafe redirect')
  if (url.hostname === 'test.actions.githubusercontent.com') {
    event('oidc')
    if (url.searchParams.get('audience') !== 'dev' || headers.Authorization !== 'Bearer mock-only') {
      throw Error('OIDC request mismatch')
    }
    return Response.json({ value: env.BAD_JWT ? 'not-a-token' : jwt() })
  }
  if (url.origin !== 'https://test.my.salesforce.com') throw Error('Unexpected endpoint')
  if (url.pathname === '/services/oauth2/token') {
    event('exchange')
    if (env.PARALLEL) await delay(200)
    if (body.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:token-exchange' ||
        body.get('subject_token_type') !== 'urn:ietf:params:oauth:token-type:id_token' ||
        body.get('subject_token')?.split('.').length !== 3 || body.get('client_id') !== 'test-client' ||
        body.size !== 4 || options.method !== 'POST') throw Error('Invalid exchange body')
    if (env.DENY) return Response.json({ error: 'secret-error-content' }, { status: 400 })
    return Response.json({
      access_token: fake(env.SESSION), scope: 'api', id: 'https://unused.invalid/id/' + org + '/' + user,
      expires_in: env.TTL, refresh_token: env.REFRESH ? 'dummy-refresh' : undefined,
    })
  }
  if (url.pathname === '/services/oauth2/revoke') {
    event(body.get('token') === (env.REFRESH ? 'dummy-refresh' : fake(env.SESSION)) ? 'revoke' : 'wrong-revoke')
    return new Response(null, { status: env.FAIL_REVOKE ? 503 : 200 })
  }
  if (url.pathname.endsWith('/sobjects/User/' + user)) {
    if (headers.Authorization !== 'Bearer ' + fake(env.SESSION)) throw Error('Unexpected identity lookup')
    return Response.json({ Username: username, Id: user })
  }
  if (url.pathname.endsWith('/sobjects/')) {
    event('probe')
    if (env.PARALLEL) {
      // Neither probe can finish until both commands have read the old session.
      const deadline = Date.now() + 5000
      while (readFileSync(events, 'utf8').split('probe\n').length < 3) {
        if (Date.now() > deadline) throw Error('Concurrent probe was blocked')
        await delay(20)
      }
    }
    if (env.UNAVAILABLE) return new Response(null, { status: 503 })
    return env.EXPIRED ? Response.json([{ errorCode: 'INVALID_SESSION_ID' }], { status: 401 }) : Response.json({})
  }
  throw Error('Unexpected request')
}

// Use the same SDK prototypes as the linked plugin, with no network or cloud profiles.
if (env.TEST_PROVIDER === 'aws') {
  const { STSClient } = await import('@aws-sdk/client-sts')
  STSClient.prototype.send = async command => {
    if (command.input.Audience[0] !== 'dev') throw Error('Unexpected audience')
    event('aws')
    return { WebIdentityToken: jwt() }
  }
}
if (env.TEST_PROVIDER === 'gcp' && env.TEST_JOB) {
  const { Compute } = await import('google-auth-library')
  Compute.prototype.fetchIdToken = async () => { event('gcp'); return jwt() }
} else if (env.TEST_PROVIDER === 'gcp') {
  const { UserRefreshClient } = await import('google-auth-library')
  UserRefreshClient.prototype.request = async options => {
    if (!options.url.endsWith('/job@test.iam.gserviceaccount.com:generateIdToken') ||
        options.data.audience !== 'dev') throw Error('Unexpected impersonation')
    event('gcp')
    return { data: { token: jwt() } }
  }
}
if (env.TEST_JOB) {
  sf.Connection.prototype.request = async url => {
    if (!url.endsWith('&columns=true')) throw Error('Unexpected request')
    return { columnMetadata: [{ columnName: 'Id' }, { columnName: 'Username' }] }
  }
}
