import { Flags } from '@oclif/core'
import { WifCommand } from '../../../command.js'
import { logout } from '../../../session.js'

export default class LogoutWif extends WifCommand {
  static summary = 'Revoke a WIF session before removing its local CLI authorization.'
  static flags = {
    'target-org': Flags.string({ char: 'o', summary: 'Alias or username. Defaults to the current target org.' }),
  }
  async execute(flags) { return logout(flags['target-org']) }
}
