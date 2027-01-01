import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apiName, apply, describe, packages, plan } from '../src/setup.js'

// An org that keeps saved metadata, and records installs and saves in order.
function fakeOrg({ installed = [], metadata = {}, install = { Status: 'SUCCESS' }, reject } = {}) {
  const calls = []
  const store = type => metadata[type] ??= {}
  const conn = {
    instanceUrl: 'https://test.my.salesforce.com',
    query: async soql => ({ records: soql.includes("'admin@example.com'") ? [{ Email: 'admin@example.com' }] : [] }),
    tooling: {
      query: async () => ({ records: installed }),
      create: async (type, data) => { calls.push('install ' + data.SubscriberPackageVersionKey); return { id: '0Hf' } },
      retrieve: async () => install,
    },
    metadata: {
      list: async ({ type }) => Object.keys(store(type)).map(fullName => ({ fullName })),
      read: async (type, names) => names.map(name => store(type)[name] ?? {}),
      upsert: async (type, [data]) => {
        if (type === reject) return [{ success: false, errors: { message: 'Not allowed' } }]
        calls.push(type)
        store(type)[data.fullName] = type === 'ExtlClntAppGlobalOauthSettings' ? { consumerKey: 'test-key', ...data } : data
        return [{ success: true }]
      },
    },
  }
  return { conn, calls, metadata }
}

const answers = { appName: 'Salesforce WIF', runAs: 'admin@example.com' }
const wait = async () => {}
const installedRow = ({ packageId }, [MajorVersion, MinorVersion, PatchVersion, BuildNumber]) => ({
  SubscriberPackageId: packageId, SubscriberPackageVersion: { MajorVersion, MinorVersion, PatchVersion, BuildNumber },
})

test('a new org gets the packages, the app and an enabled handler', async () => {
  const { conn, calls, metadata } = fakeOrg()
  const todo = await plan(conn, answers)
  assert.deepEqual(calls, [])
  assert.match(describe(todo).join('\n'), /Install ForceScript[^]*Create an external client app "Salesforce WIF"/)
  assert.deepEqual(await apply(conn, todo, { wait }), { instanceUrl: conn.instanceUrl, clientId: 'test-key' })
  assert.deepEqual(calls.slice(0, packages.length), packages.map(({ versionId }) => 'install ' + versionId))
  const [settings] = Object.values(metadata.ExtlClntAppGlobalOauthSettings)
  assert.equal(settings.isTokenExchangeEnabled, true)
  assert.equal(settings.isSecretRequiredForTokenExchange, false)
  const [policy] = Object.values(metadata.ExtlClntAppOauthConfigurablePolicies)
  assert.equal(policy.permittedUsersPolicyType, 'AdminApprovedPreAuthorized')
  assert.equal(policy.commaSeparatedPermissionSet, 'WifAccess')
  const { SalesforceWif: handler } = metadata.OauthTokenExchangeHandler
  assert.equal(handler.isEnabled, true)
  assert.equal(handler.isUserCreationAllowed, false)
  assert.deepEqual(handler.enablements, [{ apexExecutionUser: answers.runAs, externalClientApp: 'Salesforce_WIF', isDefault: true }])
})

test('a second run changes nothing and keeps other settings', async () => {
  const { conn, calls, metadata } = fakeOrg({
    installed: packages.map(item => installedRow(item, item.version)),
    metadata: {
      ExtlClntAppOauthSettings: { Mine: { fullName: 'Mine', externalClientApplication: 'Salesforce_WIF', commaSeparatedOauthScopes: 'Api, Web' } },
      ExtlClntAppOauthConfigurablePolicies: {
        Other: { fullName: 'Other', externalClientApplication: 'Other', commaSeparatedPermissionSet: 'Untouched' },
        Auto: { fullName: 'Auto', externalClientApplication: 'Salesforce_WIF', commaSeparatedPermissionSet: 'Existing' },
      },
      OauthTokenExchangeHandler: {
        Another: { fullName: 'Another', tokenHandlerApex: 'AnotherHandler' },
        Custom: { fullName: 'Custom', tokenHandlerApex: 'WifHandler', enablements: { externalClientApp: 'Other', isDefault: 'true' } },
      },
    },
  })
  const run = async () => apply(conn, await plan(conn, answers), { wait })
  await run()
  const first = structuredClone(metadata)
  await run()
  assert.deepEqual(metadata, first)
  assert(!calls.some(call => call.startsWith('install')))
  assert.equal(metadata.ExtlClntAppOauthSettings.Mine.commaSeparatedOauthScopes, 'Api, Web')
  assert.equal(metadata.ExtlClntAppOauthConfigurablePolicies.Auto.commaSeparatedPermissionSet, 'Existing,WifAccess')
  assert.equal(metadata.ExtlClntAppOauthConfigurablePolicies.Other.commaSeparatedPermissionSet, 'Untouched')
  assert.deepEqual(Object.keys(metadata.OauthTokenExchangeHandler), ['Another', 'Custom'])
  assert.deepEqual(metadata.OauthTokenExchangeHandler.Custom.enablements.map(e => e.externalClientApp), ['Other', 'Salesforce_WIF'])
})

test('only older packages are upgraded', async () => {
  const [item] = packages
  const check = async version => (await plan(fakeOrg({ installed: [installedRow(item, version)] }).conn, answers)).install.includes(item)
  assert.equal(await check([0, 0, 9, 9]), true)
  assert.equal(await check(item.version), false)
  assert.equal(await check([item.version[0] + 1, 0, 0, 1]), false)
})

test('failures stop the setup and say why', async () => {
  const failed = fakeOrg({ install: { Status: 'ERROR', Errors: { errors: [{ message: 'Namespace conflict' }] } } })
  await assert.rejects(apply(failed.conn, await plan(failed.conn, answers), { wait }), /ForceScript was not installed: Namespace conflict/)
  assert.equal(failed.calls.length, 1)
  const early = fakeOrg()
  early.conn.tooling.create = async () => { throw Object.assign(Error('invalid cross reference id'), { errorCode: 'INVALID_CROSS_REFERENCE_KEY' }) }
  await assert.rejects(apply(early.conn, await plan(early.conn, answers), { wait }), /not available in this org yet/)
  const rejected = fakeOrg({ reject: 'ExternalClientApplication' })
  await assert.rejects(apply(rejected.conn, await plan(rejected.conn, answers), { wait }), /did not save ExternalClientApplication Salesforce_WIF: Not allowed/)
  await assert.rejects(plan(fakeOrg().conn, { ...answers, runAs: 'nobody@example.com' }), /No active user/)
  for (const name of ['', '1st app', '日本語']) assert.throws(() => apiName(name), /app name/)
})
