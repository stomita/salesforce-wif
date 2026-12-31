import { createRequire } from 'node:module'
import { Socket } from 'node:net'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acquire, inspect, sourceOptions } from '../src/providers.js'
import { domain } from '../src/salesforce.js'
import { targetOf } from '../src/prerun.js'

const now = Math.floor(Date.now() / 1000)
const audience = 'urn:example:cli'
const claims = { iss: 'https://issuer.invalid', sub: 'job', aud: audience, iat: now, exp: now + 300 }
const compact = (changes, header) => {
  const part = x => Buffer.from(JSON.stringify(x)).toString('base64url')
  return [part({ alg: 'RS256', kid: 'test', ...header }), part({ ...claims, ...changes }), 'ZmFrZQ'].join('.')
}

test('preflight explains rejected structure, header, audience and time claims', () => {
  for (const [body, header, reason] of [
    [{}, { alg: 'ES384' }, /RS256/], [{}, { kid: '' }, /kid/], [{}, { crit: ['b64'] }, /header/],
    [{ iss: null }, {}, /iss/], [{ sub: ' ' }, {}, /sub/], [{ aud: [audience, 'other'] }, {}, /aud/],
    [{ aud: 'another' }, {}, /aud/], [{ iat: undefined }, {}, /iat/], [{ exp: '123' }, {}, /exp/],
    [{ iat: now + 61 }, {}, /iat/], [{ nbf: now + 61 }, {}, /nbf/], [{ exp: now }, {}, /exp/],
  ]) assert.throws(() => inspect(compact(body, header), audience, now), reason)
  assert.equal(inspect(compact({ nbf: now + 60 }), audience, now).sub, claims.sub)
  assert.equal(inspect(compact({ aud: [audience] }), audience, now).aud, audience)
  for (const input of ['opaque', 'a.b.c', 'aaaa.e30.aa', compact() + '.']) {
    assert.throws(() => inspect(input, audience), /JWT/)
  }
})

test('only HTTPS Salesforce My Domain origins can receive the token', () => {
  for (const host of ['http://dev.my.salesforce.com', 'https://dev.my.salesforce.com@evil.invalid',
    'https://dev.my.salesforce.com/path', 'https://evil.invalid', 'https://dev.my.salesforce.com:443']) {
    assert.throws(() => domain(host), /Domain/)
  }
  assert.equal(domain('https://dev.sandbox.my.salesforce.com/'), 'https://dev.sandbox.my.salesforce.com')
})

test('cloud SDKs load on demand and need no provider executables', async t => {
  const cache = createRequire(import.meta.url).cache
  const loaded = pkg => Object.keys(cache).some(p => p.includes('/node_modules/' + pkg + '/'))
  assert.equal(loaded('@aws-sdk/client-sts'), false)
  assert.equal(loaded('google-auth-library'), false)
  const dir = mkdtempSync(join(tmpdir(), 'wif-test-sdk-'))
  const previous = process.env
  process.env = { HOME: dir, PATH: dir, AWS_EC2_METADATA_DISABLED: 'true' }
  t.after(() => { process.env = previous; rmSync(dir, { recursive: true, force: true }) })
  t.mock.method(Socket.prototype, 'connect', () => { throw Error('Network disabled') })
  await assert.rejects(acquire({ provider: 'aws', audience }), /AWS_REGION/)
  assert.equal(loaded('google-auth-library'), false)
  const { STSClient } = await import('@aws-sdk/client-sts')
  process.env.AWS_REGION = 'us-west-2'
  const aws = t.mock.method(STSClient.prototype, 'send', async () => ({ WebIdentityToken: compact() }))
  assert.equal((await acquire({ provider: 'aws', audience })).claims.sub, 'job')
  assert.deepEqual(aws.mock.calls[0].arguments[0].input, { Audience: [audience], SigningAlgorithm: 'RS256' })
  aws.mock.mockImplementation(async () => ({ WebIdentityToken: compact({ exp: now }) }))
  await assert.rejects(acquire({ provider: 'aws', audience }), /exp/)
  aws.mock.mockImplementation(async () => { throw Error('private-provider-output') })
  await assert.rejects(acquire({ provider: 'aws', audience }), /^Error: Unable to obtain an ID token from aws/)

  const account = 'example@sample.iam.gserviceaccount.com'
  const options = { provider: 'gcp', audience, 'impersonate-service-account': account }
  await assert.rejects(acquire(options), /application-default login/)
  const { Compute, UserRefreshClient } = await import('google-auth-library')
  const metadata = t.mock.method(Compute.prototype, 'fetchIdToken', async () => compact())
  assert.equal((await acquire({ provider: 'gcp', audience })).claims.sub, 'job')
  assert.equal(metadata.mock.calls[0].arguments[0], encodeURIComponent(audience))
  metadata.mock.mockImplementation(async () => compact({ exp: now }))
  await assert.rejects(acquire({ provider: 'gcp', audience }), /exp/)
  metadata.mock.mockImplementation(async () => { throw Error('private-provider-output') })
  await assert.rejects(acquire({ provider: 'gcp', audience }), /^Error: Unable to obtain an ID token from gcp/)

  process.env.GOOGLE_APPLICATION_CREDENTIALS = join(dir, 'adc.json')
  const adc = json => writeFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, JSON.stringify(json))
  adc({ type: 'service_account', private_key: 'invalid-fixture' })
  await assert.rejects(acquire(options), /keys/)
  await assert.rejects(acquire({ provider: 'gcp', audience }), /keys/)
  adc({ type: 'authorized_user', client_id: 'fixture', client_secret: 'fixture', refresh_token: 'fixture' })
  await assert.rejects(acquire({ provider: 'gcp', audience }), /impersonate/)
  const generate = t.mock.method(UserRefreshClient.prototype, 'request', async () => ({ data: { token: compact() } }))
  assert.equal((await acquire(options)).claims.sub, 'job')
  const req = generate.mock.calls[0].arguments[0]
  assert.equal(req.url, 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' + account + ':generateIdToken')
  assert.equal(req.method, 'POST')
  assert.equal(req.redirect, 'error')
  assert.deepEqual(req.data, { audience })
  generate.mock.mockImplementation(async () => { throw Object.assign(Error('private-provider-output'), { response: { status: 403 } }) })
  await assert.rejects(acquire(options), e => e.message.includes('HTTP 403') && !e.message.includes('private-provider-output'))
})

test('command runs an absolute executable without shell parsing', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wif-test-bin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const command = join(dir, 'issuer ; false')
  writeFileSync(command, [
    '#!' + process.execPath,
    'if (process.argv.length !== 2 || process.env.WIF_AUDIENCE !== ' + JSON.stringify(audience) + ') process.exit(2)',
    'console.log(' + JSON.stringify(compact()) + ')',
  ].join('\n'), { mode: 0o700 })
  assert.equal((await acquire({ provider: 'command', 'token-command': command, audience })).claims.sub, 'job')
  assert.throws(() => sourceOptions({ provider: 'command', audience, 'token-command': './run' }), /absolute/)
  assert.throws(() => sourceOptions({ provider: 'aws', audience, 'token-command': command }), /command/)
  writeFileSync(command, '#!/bin/sh\necho private-provider-output >&2\nexit 2\n')
  await assert.rejects(acquire({ provider: 'command', audience, 'token-command': command }),
    e => e.message.includes('Unable to obtain') && !e.message.includes('private-provider-output'))
})

test('hook resolves explicit flag forms, skips other command types and help', () => {
  const command = { id: 'data:query', flags: { 'target-org': { char: 'o' } } }
  for (const argv of [['-o','dev'], ['--target-org=dev'], ['--target-org','dev'], ['-odev']]) {
    assert.equal(targetOf({ Command: command, argv }), 'dev')
  }
  assert.equal(targetOf({ Command: command, argv: [] }), undefined)
  for (const argv of [['--help'], ['--flags-dir', 'test'], ['-o']]) {
    assert.equal(targetOf({ Command: command, argv }), false)
  }
  for (const Command of [{ id: 'version' }, { ...command, id: 'org:logout' }]) {
    assert.equal(targetOf({ Command, argv: [] }), false)
  }
})
