import { Flags } from '@oclif/core'
import { WifCommand, sourceFlags } from '../../command.js'
import { acquire } from '../../providers.js'

export default class WifToken extends WifCommand {
  static summary = 'Inspect unverified ID token claims without exchanging the token.'
  static flags = {
    ...sourceFlags,
    'show-token': Flags.boolean({ summary: 'Write the raw ID token to stdout. Never use in logs.' }),
  }
  async execute(flags) {
    const { token, claims } = await acquire(flags)
    return flags['show-token'] ? token : claims
  }
}
