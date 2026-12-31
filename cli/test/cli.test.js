import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const login = ['org', 'login', 'wif', '--instance-url', 'https://test.my.salesforce.com',
  '--client-id', 'test-client', '--provider', 'github', '--audience', 'dev', '--alias', 'demo', '--set-default']
const logout = ['org', 'logout', 'wif', '-o', 'demo']
const query = ['data', 'query', '--query', 'SELECT Id FROM User', '--api-version', '68.0', '--json']
const token = ['wif', 'token', '--provider', 'github', '--audience', 'dev']

function isolated(t) {
  const home = mkdtempSync(join(tmpdir(), 'wif-test-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const events = join(home, 'events')
  const env = {
    HOME: home, WIF_TEST_HOME: home, PATH: process.env.PATH,
    SF_USE_GENERIC_UNIX_KEYCHAIN: 'true', SF_DISABLE_LOG_FILE: 'true',
    SF_DISABLE_TELEMETRY: 'true', SF_DISABLE_AUTOUPDATE: 'true', SF_LOG_LEVEL: 'fatal',
    NODE_OPTIONS: '--import=' + new URL('./fixtures/offline.js', import.meta.url).href,
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://test.actions.githubusercontent.com/id?x=1',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock-only', SESSION: '1', EXPECT: '1',
  }
  const options = extra => ({ cwd: home, env: { ...env, ...extra }, encoding: 'utf8', timeout: 20000 })
  const checkResult = (args, result, success) => {
    if (result.error) throw result.error
    const output = result.stdout + result.stderr
    if (/dummy-session|mock-only|hidden-claim|secret-error-content|dummy-refresh/.test(output) ||
        (!args.includes('--show-token') && output.includes('eyJhbGci'))) throw Error('Sensitive output.')
    if ((result.status === 0) !== success) throw Error(args[0] + ' unexpected status: ' + output.slice(0, 600))
    return { output: result.stdout.trim(), status: result.status }
  }
  const history = () => readFileSync(events, 'utf8').trim().split('\n').filter(Boolean)
  const run = (args, extra = {}, success = true) => {
    writeFileSync(events, '')
    const result = spawnSync('sf', args, options(extra))
    return { ...checkResult(args, result, success), events: history() }
  }
  const parallel = async extra => {
    writeFileSync(events, '')
    const results = await Promise.all([query, [...query, '-o', 'demo']].map(args =>
      new Promise(resolve => {
        execFile('sf', args, options({ PARALLEL: '1', ...extra }), (error, stdout, stderr) =>
          resolve({ args, stdout, stderr, status: error ? error.code ?? 1 : 0 }))
      })
    ))
    for (const result of results) checkResult(result.args, result, true)
    return history()
  }
  run(['plugins', 'link', root, '--no-install'])
  return { run, home, parallel }
}

test('token preview and explicit raw output, errors do not echo tokens', t => {
  const { run } = isolated(t)
  assert.equal(JSON.parse(run(token).output).sub, 'test-job')
  const preview = JSON.parse(run([...token, '--json']).output)
  assert.equal(preview.result.sub, 'test-job')
  assert.equal(run([...token, '--show-token']).output.split('.').length, 3)
  assert.deepEqual(run(login, { BAD_JWT: '1' }, false).events, ['oidc'])
  assert.deepEqual(run(login, { DENY: '1' }, false).events, ['oidc', 'exchange'])
  assert.deepEqual(run(login, { REFRESH: '1' }, false).events, ['oidc', 'exchange', 'revoke'])
})

test('real sf parser, alias, default org, same-command renewal and revoke before removal', t => {
  const { run, home } = isolated(t)
  assert.deepEqual(run([...login, '--json'], { TTL: '3600' }).events, ['oidc', 'exchange'])
  const dir = join(home, '.sf/wif')
  const file = join(dir, readdirSync(dir)[0])
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const profile = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(Object.keys(profile).sort(), ['audience','clientId','fingerprint','host','provider','renewAt'])
  assert.ok(profile.renewAt > Date.now())
  assert.deepEqual(run([...query, '-o', 'unknown'], {}, false).events, [])
  assert.deepEqual(run([...query, '-o', 'demo']).events, ['query-ok'])
  writeFileSync(file, JSON.stringify({ ...profile, renewAt: Date.now() - 1 }))
  assert.deepEqual(run(query, { SESSION: '2', EXPECT: '2' }).events, ['oidc', 'exchange', 'query-ok'])
  const current = { SESSION: '2', EXPECT: '2' }
  assert.deepEqual(run([...query, '--target-org=demo'], current).events, ['probe', 'query-ok'])
  const unavailable = run(query, { UNAVAILABLE: '1' }, false)
  assert.deepEqual(unavailable.events, ['probe'])
  assert.equal(unavailable.status, 1)
  const failure = JSON.parse(unavailable.output)
  assert.equal(failure.status, 1)
  assert.equal(failure.exitCode, 1)
  assert.match(failure.message, /session status/)
  assert.deepEqual(run(query, { EXPIRED: '1', CHANGED: '1', SESSION: '3' }, false).events,
    ['probe', 'oidc', 'exchange', 'revoke'])
  assert.deepEqual(run([...query, '--target-org', 'demo'], { SESSION: '4', EXPECT: '4', EXPIRED: '1' }).events,
    ['probe', 'oidc', 'exchange', 'query-ok'])
  assert.deepEqual(run(logout, { SESSION: '4', FAIL_REVOKE: '1' }, false).events, ['revoke'])
  assert.ok(existsSync(file))
  assert.deepEqual(run(logout, { SESSION: '4' }).events, ['revoke'])
  assert.ok(!existsSync(file))
  assert.deepEqual(run(logout, {}, false).events, [])
  assert.deepEqual(run([...query, '-o', 'demo'], {}, false).events, [])
  assert.deepEqual(run(login, { SESSION: '5' }).events, ['oidc', 'exchange'])
  assert.deepEqual(run(['org', 'logout', 'wif'], { SESSION: '5' }).events, ['revoke'])
})

test('non-WIF auth is never refreshed, overwritten or revoked', t => {
  const { run, home } = isolated(t)
  run(login)
  const dir = join(home, '.sf/wif')
  const file = join(dir, readdirSync(dir)[0])
  // Simulate the stale sidecar left after a regular CLI login replaced a WIF session.
  const profile = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...profile, fingerprint: 'different', renewAt: 0 }))
  assert.deepEqual(run(query, { EXPIRED: '1' }).events, ['query-ok'])
  assert.deepEqual(run(logout, {}, false).events, [])
  assert.deepEqual(run(login, {}, false).events, [])
  const other = login.map(arg => arg === 'demo' ? 'other' : arg)
  assert.deepEqual(run(other, { SESSION: '2' }, false).events, ['oidc', 'exchange', 'revoke'])
  assert.deepEqual(run([...query, '-o', 'demo']).events, ['query-ok'])
  writeFileSync(file, 'not-json')
  assert.deepEqual(run(query).events, ['query-ok'])
})

test('two sf processes can probe and use a valid session concurrently', async t => {
  const { run, parallel } = isolated(t)
  run(login)
  assert.deepEqual(await parallel(), ['probe', 'probe', 'query-ok', 'query-ok'])
})

test('two sf processes observing expiry exchange once and both use the replacement', async t => {
  const { run, parallel } = isolated(t)
  run(login)
  const events = await parallel({ EXPIRED: '1', SESSION: '2', EXPECT: '2' })
  assert.deepEqual(events, ['probe', 'probe', 'oidc', 'exchange', 'query-ok', 'query-ok'])
})

test('no lock on a fresh session, stale lock is recovered when renewal is needed', t => {
  const { run, home } = isolated(t)
  run(login, { TTL: '600' })
  const dir = join(home, '.sf/wif')
  const file = join(dir, readdirSync(dir)[0])
  const lock = file + '.lock'
  mkdirSync(lock)
  const old = new Date(Date.now() - 60000)
  utimesSync(lock, old, old)
  assert.deepEqual(run(query).events, ['query-ok'])
  assert.ok(existsSync(lock))
  const profile = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...profile, renewAt: Date.now() - 1 }))
  assert.deepEqual(run(query, { SESSION: '2', EXPECT: '2' }).events, ['oidc', 'exchange', 'query-ok'])
  assert.ok(!existsSync(lock))
})

test('JSON success, operational errors and usage errors match sf exit codes', t => {
  const { run } = isolated(t)
  const json = (args, expected, extra) => {
    const { output, status } = run([...args, '--json'], extra, expected === 0)
    const data = JSON.parse(output)
    assert.equal(status, expected)
    assert.equal(data.status, status)
    assert.deepEqual(data.warnings, [])
    assert.ok(!('error' in data))
    if (expected === 0) {
      assert.deepEqual(Object.keys(data).sort(), ['result', 'status', 'warnings'])
      return data.result
    }
    assert.equal(data.exitCode, status)
    assert.equal(data.code, String(status))
    assert.ok(data.name && data.message && data.commandName)
    assert.equal(data.context, data.commandName)
    assert.ok(!('result' in data))
    return data
  }
  assert.equal(json(token, 0).sub, 'test-job')
  assert.equal(json([...token, '--show-token'], 0).split('.').length, 3)
  assert.equal(json(token.slice(0, -2), 2).commandName, 'WifToken')
  assert.equal(json(login, 1, { DENY: '1' }).commandName, 'LoginWif')
  assert.equal(json(login, 0).alias, 'demo')
  assert.equal(json(logout, 1, { FAIL_REVOKE: '1' }).commandName, 'LogoutWif')
  assert.equal(json(logout, 0).username, 'work@example.invalid')
})

for (const provider of ['aws', 'gcp']) {
  test(provider + ' uses the saved provider and account on renewal', t => {
    const { run, home } = isolated(t)
    const args = login.map(value => value === 'github' ? provider : value)
    const config = { TEST_PROVIDER: provider, AWS_REGION: 'us-west-2' }
    if (provider === 'gcp') {
      args.push('--impersonate-service-account', 'job@test.iam.gserviceaccount.com')
      config.GOOGLE_APPLICATION_CREDENTIALS = join(home, 'adc.json')
      writeFileSync(config.GOOGLE_APPLICATION_CREDENTIALS, JSON.stringify({
        type: 'authorized_user', client_id: 'fixture', client_secret: 'fixture', refresh_token: 'fixture',
      }))
    }
    assert.deepEqual(run(args, config).events, [provider, 'exchange'])
    assert.deepEqual(run(query, { ...config, EXPIRED: '1', SESSION: '2', EXPECT: '2' }).events,
      ['probe', provider, 'exchange', 'query-ok'])
    assert.deepEqual(run(logout, { SESSION: '2' }).events, ['revoke'])
  })
}
