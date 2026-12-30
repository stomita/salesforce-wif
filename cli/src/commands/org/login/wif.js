import { Flags } from '@oclif/core'
import { WifCommand, sourceFlags } from '../../../command.js'
import { login } from '../../../session.js'

export default class LoginWif extends WifCommand {
  static summary = 'Exchange an OIDC ID token and save a Salesforce CLI login.'
  static flags = {
    ...sourceFlags,
    'instance-url': Flags.string({ required: true, summary: 'Salesforce My Domain URL.' }),
    'client-id': Flags.string({ required: true, summary: 'External Client App consumer key.' }),
    alias: Flags.string({ char: 'a', summary: 'Unused local alias.' }),
    'set-default': Flags.boolean({ char: 's', summary: 'Set this login as the default org.' }),
  }
  async execute(flags) { return login(flags) }
}
