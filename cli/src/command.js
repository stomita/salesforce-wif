import { Command, Flags } from '@oclif/core'
import { errorJson } from './output.js'
import { providers, WifError } from './providers.js'

export const sourceFlags = {
  provider: Flags.string({ required: true, options: providers, summary: 'ID token provider.' }),
  audience: Flags.string({ required: true, summary: 'Audience registered in Salesforce for the issuer.' }),
  'token-command': Flags.string({ summary: 'Absolute executable path for command. No shell or arguments.' }),
  'impersonate-service-account': Flags.string({ summary: 'Request an ID token for this service account using Google user ADC.' }),
}

export class WifCommand extends Command {
  static enableJsonFlag = true

  toSuccessJson(result) {
    return { status: 0, result, warnings: [] }
  }

  toErrorJson(error) {
    // oclif sets process.exitCode before invoking this method. In particular,
    // argument errors exit with 2 while runtime failures normally exit with 1.
    const status = process.exitCode ?? error.oclif?.exit ?? error.exitCode ?? 1
    return errorJson(this.constructor.name, error.message, status, error.name)
  }

  async run() {
    const { flags } = await this.parse(this.constructor)
    try {
      const result = await this.execute(flags)
      if (!this.jsonEnabled()) this.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2))
      return result
    } catch (error) {
      this.error(error instanceof WifError ? error.message : 'WIF operation failed. Check local CLI authorization and permissions.')
    }
  }
}
