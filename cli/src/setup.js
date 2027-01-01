import { setTimeout as sleep } from 'node:timers/promises'
import { check, WifError } from './providers.js'

// Released versions that this plugin installs, in order of installation.
export const packages = [
  { name: 'ForceScript', packageId: '033g8000000yfgDAAQ', versionId: '04tg8000000pGltAAE', version: [0, 2, 0, 1] },
  { name: 'Salesforce WIF', packageId: '033gL000000nCmPQAU', versionId: '04tgL000000vSdtQAE', version: [0, 1, 0, 1] },
]

const permissionSet = 'WifAccess'
const handlerClass = 'WifHandler'
const quote = text => "'" + text.replace(/[\\']/g, '\\$&') + "'"
const list = value => value == null ? [] : Array.isArray(value) ? value : [value]
const newer = (a, b) => {
  const i = a.findIndex((n, k) => n !== b[k])
  return i >= 0 && a[i] > b[i]
}

export function apiName(label) {
  const name = label.normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  check(/^[a-zA-Z]\w*$/.test(name) && name.length <= 60,
    'Use an app name of up to 60 characters that starts with a letter and uses letters, digits and spaces.')
  return name
}

const reason = error => String(error?.message ?? error).split('\n')[0]

async function read(conn, type, name) {
  const [found] = list(await conn.metadata.read(type, [name]))
  return found?.fullName ? found : undefined
}

async function save(conn, type, data) {
  let result
  try { [result] = list(await conn.metadata.upsert(type, [data])) } catch (error) { result = { errors: error } }
  if (String(result?.success) !== 'true') {
    throw new WifError(`Salesforce did not save ${type} ${data.fullName}: ` +
      (list(result?.errors).map(reason).join(' ') || 'unknown error'))
  }
}

// Read the org and work out what is left to do. Changes nothing.
export async function plan(conn, { appName, runAs }) {
  const app = apiName(appName)
  const installed = (await conn.tooling.query(`SELECT SubscriberPackageId, SubscriberPackageVersion.MajorVersion,
    SubscriberPackageVersion.MinorVersion, SubscriberPackageVersion.PatchVersion, SubscriberPackageVersion.BuildNumber
    FROM InstalledSubscriberPackage`)).records
  const install = packages.filter(({ packageId, version }) => {
    const v = installed.find(row => row.SubscriberPackageId === packageId)?.SubscriberPackageVersion
    return !v || newer(version, [v.MajorVersion, v.MinorVersion, v.PatchVersion, v.BuildNumber])
  })
  const [user] = (await conn.query(`SELECT Email FROM User WHERE IsActive = true AND Username = ${quote(runAs)}`)).records
  check(user, `No active user ${runAs} in the org.`)
  return { app, appName, runAs, email: user.Email, install, appExists: Boolean(await read(conn, 'ExternalClientApplication', app)) }
}

export function describe({ install, app, appName, appExists, runAs }) {
  return [
    ...install.map(({ name, version }) => `Install ${name} ${version.join('.')} for administrators`),
    `${appExists ? 'Update the' : 'Create an'} external client app "${appName}" (${app}): token exchange without a secret, for users with the WIF Access permission set`,
    `Create or update the token exchange handler, which runs as ${runAs}, and enable it for the app`,
  ]
}

async function installPackage(conn, { name, versionId }, wait) {
  let id
  try {
    ({ id } = await conn.tooling.create('PackageInstallRequest', {
      SubscriberPackageVersionKey: versionId, SecurityType: 'None', NameConflictResolution: 'Block', PackageInstallSource: 'U',
    }))
  } catch (error) {
    // A new version takes a while to reach every Salesforce instance.
    throw new WifError(error.errorCode === 'INVALID_CROSS_REFERENCE_KEY'
      ? `${name} is not available in this org yet. Run the command again in a few minutes.`
      : `${name} was not installed: ${reason(error)}`)
  }
  for (let i = 0; i < 180; i++) {
    const { Status: status, Errors: errors } = await conn.tooling.retrieve('PackageInstallRequest', id)
    if (status === 'SUCCESS') return
    if (status === 'ERROR') {
      throw new WifError(`${name} was not installed: ` + (list(errors?.errors).map(reason).join(' ') || 'unknown error'))
    }
    await wait(5000)
  }
  throw new WifError(`${name} is still being installed. Run the command again when Salesforce reports that it finished.`)
}

// The parts of an app can have any name, so find them by the app they belong to.
async function part(conn, type, app) {
  const names = list(await conn.metadata.list({ type })).map(({ fullName }) => fullName)
  for (let i = 0; i < names.length; i += 10) {
    const found = list(await conn.metadata.read(type, names.slice(i, i + 10)))
      .find(({ externalClientApplication }) => externalClientApplication === app)
    if (found) return found
  }
}

// An existing app keeps its own scopes, callback URL and permission sets.
async function configureApp(conn, { app, appName, email }) {
  if (!await read(conn, 'ExternalClientApplication', app)) {
    await save(conn, 'ExternalClientApplication', {
      fullName: app, label: appName, contactEmail: email, distributionState: 'Local', isProtected: false,
    })
  }
  const configure = async (type, suffix, defaults, settings) => {
    const old = await part(conn, type, app)
    const base = { fullName: `${app}_${suffix}`, label: `${appName} ${suffix}`, externalClientApplication: app, ...defaults }
    await save(conn, type, { ...base, ...old, ...settings?.(old) })
  }
  await configure('ExtlClntAppOauthSettings', 'OAuth', { commaSeparatedOauthScopes: 'Api' })
  // Salesforce requires a callback URL, but token exchange does not use it.
  await configure('ExtlClntAppGlobalOauthSettings', 'Global',
    { callbackUrl: conn.instanceUrl + '/services/oauth2/success' },
    () => ({ isTokenExchangeEnabled: true, isSecretRequiredForTokenExchange: false }))
  await configure('ExtlClntAppOauthConfigurablePolicies', 'Policy', {}, old => ({
    isTokenExchangeFlowEnabled: true,
    permittedUsersPolicyType: 'AdminApprovedPreAuthorized',
    commaSeparatedPermissionSet: [...new Set([...(old?.commaSeparatedPermissionSet ?? '').split(',').map(name => name.trim()).filter(Boolean), permissionSet])].join(','),
  }))
}

async function configureHandler(conn, { app, runAs }) {
  const type = 'OauthTokenExchangeHandler'
  const names = list(await conn.metadata.list({ type })).map(({ fullName }) => fullName)
  let handler
  for (const name of names) {
    const found = await read(conn, type, name)
    if (found?.tokenHandlerApex === handlerClass) { handler = found; break }
  }
  handler ??= {
    fullName: 'SalesforceWif', developerName: 'SalesforceWif', masterLabel: 'Salesforce WIF',
    description: 'Accepts the ID tokens of registered workloads', tokenHandlerApex: handlerClass,
    isIdTokenSupported: true, isAccessTokenSupported: false, isJwtSupported: false, isRefreshTokenSupported: false,
    isSaml2Supported: false, isUserCreationAllowed: false, isContactCreationAllowed: false, isProtected: false,
  }
  const others = list(handler.enablements).filter(({ externalClientApp }) => externalClientApp !== app)
  // Salesforce accepts an enabled app only on a handler that exists.
  if (!names.includes(handler.fullName)) await save(conn, type, { ...handler, isEnabled: false })
  await save(conn, type, {
    ...handler, isEnabled: true, enablements: [...others, { apexExecutionUser: runAs, externalClientApp: app, isDefault: true }],
  })
}

export async function apply(conn, todo, { progress = () => {}, wait = sleep } = {}) {
  for (const item of todo.install) {
    progress(`Installing ${item.name}. This can take several minutes.`)
    await installPackage(conn, item, wait)
  }
  progress('Configuring the external client app.')
  await configureApp(conn, todo)
  progress('Configuring the token exchange handler.')
  await configureHandler(conn, todo)
  const clientId = (await part(conn, 'ExtlClntAppGlobalOauthSettings', todo.app))?.consumerKey
  check(clientId, 'The setup finished, but the Consumer Key could not be read. Open the app in Setup to find it.')
  return { instanceUrl: conn.instanceUrl, clientId }
}
