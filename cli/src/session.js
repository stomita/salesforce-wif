import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import lockfile from 'proper-lockfile'
import { AuthInfo, AuthRemover, ConfigAggregator, Global, StateAggregator } from '@salesforce/core'
import { check, sourceOptions, WifError } from './providers.js'
import { domain, exchange, invalidSession, revoke, sameId } from './salesforce.js'

const hash = text => createHash('sha256').update(text).digest('hex')
const directory = () => join(Global.SF_DIR, 'wif')
const filename = username => join(directory(), hash(username) + '.json')

async function locked(username, fn) {
  await mkdir(directory(), { recursive: true, mode: 0o700 })
  // The profile can be absent on first login and is atomically replaced on renewal.
  // Lock its path, refreshing the directory mtime even during slow network calls.
  let release
  let lost = false
  try {
    release = await lockfile.lock(filename(username), {
      realpath: false, stale: 30000, update: 5000,
      retries: { retries: 90, minTimeout: 50, maxTimeout: 500, randomize: true },
      onCompromised: () => { lost = true },
    })
  } catch {
    throw new WifError('Cannot lock WIF login. Check permissions or retry after other sf commands finish.')
  }
  const assertOwned = () => check(!lost, 'Lost the WIF login lock. Retry the command.')
  try {
    return await fn(assertOwned)
  } finally {
    if (!lost) await release()
  }
}

async function store(settings, fields, renewAt, auth, previousToken) {
  const path = filename(fields.username)
  const temp = path + '.' + randomUUID()
  const profile = { ...settings, renewAt, fingerprint: hash(fields.accessToken) }
  try {
    await writeFile(temp, JSON.stringify(profile), { mode: 0o600, flag: 'wx' })
    await auth.save({ accessToken: fields.accessToken })
    try {
      await rename(temp, path)
    } catch (error) {
      // Preserve the original WIF binding if the replacement profile can't be installed.
      if (previousToken) await auth.save({ accessToken: previousToken })
      throw error
    }
  } finally { await rm(temp, { force: true }) }
}

// A normal login may have replaced this username since the last WIF login.
async function current(username) {
  const file = filename(username)
  if (!existsSync(file)) return
  const state = await StateAggregator.getInstance()
  const fields = await state.orgs.peek(username, true)
  if (!fields?.accessToken || fields.refreshToken || fields.privateKey || fields.username !== username) return
  const profile = JSON.parse(await readFile(file, 'utf8'))
  if (profile.fingerprint !== hash(fields.accessToken) || profile.host !== fields.instanceUrl) return
  return { profile, fields }
}

async function resolveTarget(target) {
  const name = target ?? (await ConfigAggregator.create()).getInfo('target-org').value
  if (typeof name !== 'string' || !name || name.includes('!')) return
  return (await StateAggregator.getInstance()).aliases.resolveUsername(name)
}

export async function login(flags) {
  const host = domain(flags['instance-url'])
  const settings = { host, clientId: flags['client-id'], ...sourceOptions(flags) }
  const state = await StateAggregator.getInstance()
  const alias = flags.alias
  if (alias !== undefined) {
    check(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(alias), 'Use a simple alphanumeric alias with optional - or _.')
    check(!state.aliases.has(alias), 'Alias already in use. Log out first or choose another alias.')
  }
  return exchange(settings, (fields, renewAt) => locked(fields.username, async assertOwned => {
    const { username } = fields
    check(!await state.orgs.hasFile(username), 'This username already has a CLI login. Log out first.')
    const auth = await AuthInfo.create({ username, accessTokenOptions: {
      ...fields, instanceUrl: host, loginUrl: host, isDevHub: false, namespacePrefix: null,
    } })
    assertOwned()
    try {
      await store(settings, fields, renewAt, auth)
      await auth.handleAliasAndDefaultSettings({ alias, setDefault: flags['set-default'] })
    } catch (error) {
      await (await AuthRemover.create()).removeAuth(username)
      await rm(filename(username), { force: true })
      throw error
    }
    return { username, alias, instanceUrl: host }
  }))
}

export async function logout(target) {
  const username = await resolveTarget(target)
  check(username && existsSync(filename(username)), 'No matching WIF login.')
  return locked(username, async assertOwned => {
    const session = await current(username)
    check(session, 'Current login is not WIF. Nothing was removed.')
    await revoke(session.profile.host, session.fields.accessToken)
    check((await current(username))?.fields.accessToken === session.fields.accessToken,
      'Login changed during logout. Local authorization retained.')
    assertOwned()
    await (await AuthRemover.create()).removeAuth(username)
    await rm(filename(username), { force: true })
    return { username }
  })
}

export async function renew(target) {
  // Failures during detection must not interfere with unrelated CLI authorizations.
  let username, observed
  try {
    if (!existsSync(directory())) return false
    username = await resolveTarget(target)
    if (!username) return false
    observed = await current(username)
    if (!observed) return false
  } catch { return false }

  const { profile, fields } = observed
  if (profile.renewAt == null) {
    if (!await invalidSession(profile.host, fields.accessToken)) return false
  } else if (Date.now() < profile.renewAt) return false

  return locked(username, async assertOwned => {
    // A concurrent command may have refreshed, replaced or removed this login.
    const session = await current(username)
    if (!session || session.profile.fingerprint !== profile.fingerprint ||
        session.profile.renewAt !== profile.renewAt) return false

    const settings = { host: profile.host, clientId: profile.clientId, ...sourceOptions(profile) }
    return exchange(settings, async (next, renewAt) => {
      check(username === next.username && sameId(fields.orgId, next.orgId) && sameId(fields.userId, next.userId),
        'WIF mapped to a different Salesforce identity. Login unchanged.')
      const latest = await current(username)
      check(latest?.fields.accessToken === fields.accessToken, 'CLI login changed during WIF renewal.')
      const auth = await AuthInfo.create({ username })
      assertOwned()
      await store(settings, next, renewAt, auth, fields.accessToken)
      return true
    })
  })
}
