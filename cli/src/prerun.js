import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { errorJson } from './output.js'
import { WifError } from './providers.js'

export function targetOf({ Command, argv }) {
  const flag = Command.flags?.['target-org']
  if (!flag || /^(org:login|org:logout|wif:|auth:logout|force:auth:logout)/.test(Command.id)) return false
  let target
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') break
    if (['-h', '--help', '--flags-dir'].includes(arg) || arg.startsWith('--flags-dir=')) return false
    const short = flag.char === 'o' && arg.startsWith('-o')
    if (arg === '--target-org' || (short && arg === '-o')) {
      target = argv[++i] || false
    } else if (arg.startsWith('--target-org=')) {
      target = arg.slice('--target-org='.length) || false
    } else if (short) {
      target = arg.slice(2).replace(/^=/, '') || false
    } else if (arg.startsWith('--targetusername') || arg === '-u') return false
  }
  return target
}

export default async function prerun(options) {
  if (!existsSync(join(homedir(), '.sf', 'wif'))) return
  const target = targetOf(options)
  if (target === false) return
  try {
    const { renew } = await import('./session.js')
    await renew(target)
  } catch (error) {
    const message = error instanceof WifError ? error.message : 'Unable to renew WIF login.'
    // A prerun failure occurs before the target command's own JSON handler runs.
    if (options.argv.includes('--json')) {
      this.log(JSON.stringify(errorJson(options.Command.name, message, 1)))
      this.exit(1)
    }
    this.error(message, { exit: 1 })
  }
}
