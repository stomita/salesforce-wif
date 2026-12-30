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
    [{}, { alg: 'ES384' }, /RS256/], [{}, { kid: '' }, /kid/], [{}, { jwk: {} }, /header/],
    [{ iss: null }, {}, /iss/], [{ sub: ' ' }, {}, /sub/], [{ aud: [audience] }, {}, /aud/],
    [{ aud: 'another' }, {}, /aud/], [{ iat: undefined }, {}, /iat/], [{ exp: '123' }, {}, /exp/],
    [{ iat: now + 61 }, {}, /iat/], [{ nbf: now + 61 }, {}, /nbf/], [{ exp: now }, {}, /exp/],
  ]) assert.throws(() => inspect(compact(body, header), audience, now), reason)
  assert.equal(inspect(compact({ nbf: now + 60 }), audience, now).sub, claims.sub)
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

test('GCP metadata uses fixed service account URL and metadata header', async () => {
  const { claims: actual } = await acquire({ provider: 'gcp', audience }, async (url, opts) => {
    assert.equal(url.origin, 'http://metadata.google.internal')
    assert.equal(url.pathname, '/computeMetadata/v1/instance/service-accounts/default/identity')
    assert.equal(url.searchParams.get('audience'), audience)
    assert.equal(opts.headers['Metadata-Flavor'], 'Google')
    assert.equal(opts.redirect, 'error')
    return new Response(compact())
  })
  assert.equal(actual.sub, 'job')
})

test('AWS, gcloud and command use only test executables, without shell parsing', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wif-test-bin-'))
  const previous = process.env.PATH
  t.after(() => { process.env.PATH = previous; rmSync(dir, { recursive: true, force: true }) })
  process.env.PATH = dir
  const account = 'example@sample.iam.gserviceaccount.com'
  const command = join(dir, 'issuer ; false')
  const fixture = (name, args) => {
    const source = [
      '#!' + process.execPath,
      'if (JSON.stringify(process.argv.slice(2)) !== ' + JSON.stringify(JSON.stringify(args)) + ') process.exit(2)',
      'if (process.env.WIF_AUDIENCE !== ' + JSON.stringify(audience) + ') process.exit(3)',
      'const part = x => Buffer.from(JSON.stringify(x)).toString("base64url")',
      'console.log([part({alg:"RS256",kid:"test"}),part(' + JSON.stringify(claims) + '),"ZmFrZQ"].join("."))',
    ].join('\n')
    writeFileSync(name, source, { mode: 0o700 })
  }
  fixture(join(dir, 'aws'), ['sts','get-web-identity-token','--audience',audience,
    '--signing-algorithm','RS256','--query','WebIdentityToken','--output','text','--no-cli-pager'])
  const gcloud = join(dir, 'gcloud')
  writeFileSync(gcloud, '#!/bin/sh\n[ "$*" = "auth print-access-token --quiet" ] && echo google-access\n', { mode: 0o700 })
  const generate = async (url, opts) => {
    assert.equal(url, 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' + account + ':generateIdToken')
    assert.equal(opts.headers.Authorization, 'Bearer google-access')
    assert.equal(opts.redirect, 'error')
    assert.deepEqual(JSON.parse(opts.body), { audience })
    return Response.json({ token: compact() })
  }
  fixture(command, [])
  for (const opts of [{ provider: 'aws' }, { provider: 'gcp', 'impersonate-service-account': account },
    { provider: 'command', 'token-command': command }]) {
    assert.equal((await acquire({ ...opts, audience }, generate)).claims.sub, 'job')
  }
  await assert.rejects(acquire({ provider: 'gcp', audience, 'impersonate-service-account': account },
    async () => new Response('private-provider-output', { status: 403 })),
    e => e.message.includes('HTTP 403') && !e.message.includes('private-provider-output'))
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
  for (const Command of [{ id: 'version' }, { ...command, id: 'org:logout:wif' }]) {
    assert.equal(targetOf({ Command, argv: [] }), false)
  }
})
