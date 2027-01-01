import { createInterface } from 'node:readline/promises'
import { Flags } from '@oclif/core'
import { ConfigAggregator, Org } from '@salesforce/core'
import { WifCommand } from '../../command.js'
import { check } from '../../providers.js'
import { apply, describe, plan } from '../../setup.js'

export default class WifSetup extends WifCommand {
  static summary = 'Install WIF in an org and configure its app and token exchange handler.'
  static description = 'Asks for what it needs, shows the changes, and makes them after you confirm. Run it again to continue after a failure.'
  static flags = {
    'target-org': Flags.string({ char: 'o', summary: 'Username or alias of an administrator login. Defaults to your default org.' }),
    'app-name': Flags.string({ summary: 'Name of the external client app to create or update.' }),
    'run-as': Flags.string({ summary: 'Username of the administrator that the handler runs as.' }),
    'no-prompt': Flags.boolean({ summary: 'Use the defaults for missing flags and do not ask for confirmation.' }),
  }

  async execute(flags) {
    const interactive = !flags['no-prompt']
    check(!interactive || (process.stdin.isTTY && !this.jsonEnabled()), 'Use --no-prompt when there is no terminal or with --json.')
    const target = flags['target-org'] ?? (await ConfigAggregator.create()).getInfo('target-org').value
    check(target, 'Choose an org with --target-org.')
    const org = await Org.create({ aliasOrUsername: target })
    const conn = org.getConnection('68.0')
    const prompt = interactive && createInterface({ input: process.stdin, output: process.stderr })
    try {
      const ask = async (question, value, fallback) =>
        value ?? ((prompt && (await prompt.question(`${question} (${fallback}): `)).trim()) || fallback)
      const appName = await ask('Name of the external client app', flags['app-name'], 'Salesforce WIF')
      const runAs = await ask('Administrator that the handler runs as', flags['run-as'], org.getUsername())
      const todo = await plan(conn, { appName, runAs })
      this.logToStderr(`\nThis will make the following changes in ${conn.instanceUrl}:\n` +
        describe(todo).map(line => `  - ${line}`).join('\n') + '\n')
      if (prompt) check(/^y(es)?$/i.test((await prompt.question('Continue? (y/N): ')).trim()), 'Cancelled. Nothing was changed.')
      const result = await apply(conn, todo, { progress: text => this.logToStderr(text) })
      if (this.jsonEnabled()) return result
      return `\nWIF is ready. Give these values to the owner of the workload:\n  Instance URL: ${result.instanceUrl}\n  Consumer Key: ${result.clientId}\n\n` +
        'Next, prepare the user that the workload acts as, and register the issuer and the workload:\nhttps://github.com/stomita/salesforce-wif/blob/main/docs/setup.md'
    } finally { if (prompt) prompt.close() }
  }
}
