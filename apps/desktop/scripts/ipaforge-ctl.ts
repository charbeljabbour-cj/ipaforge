// Fork tool: controls the running IPAForge app through its control socket (src/main/control/serve-control.ts), with
// the app's own signed-in accounts, certificates and devices. Anything the window can do goes through the same RPC.
//
//   pnpm --filter @ipaforge/desktop ctl status        accounts, teams, devices, and each device's apps with expiry
//   … ctl devices | accounts
//   … ctl apps [--udid U]                              apps signed by your teams, soonest to expire first
//   … ctl plan <file.ipa>                              read-only: update or new install, the new bundle id
//   … ctl install <file.ipa…> [--update]               sign and install; --update refuses a new install
//   … ctl refresh [<bundleId>…]                         the given apps, or every app IPAForge installed there
//   … ctl logs [--follow] [--grep TEXT] [--limit N]
//   … ctl call <method> [<json-arg>…]                  any EngineClient method, e.g. `call systemCheck`
//
// Common: --account <id|Apple ID>, --team <id>, --udid <udid>, --socket <path>, --json (raw events and results).
// Prompts (password, 2FA code, which app to remove, …): `--answer KIND=VALUE` answers one in advance, else it is
// asked on the terminal, else declined so the run stops instead of waiting.

import { connect } from 'node:net'
import { join } from 'node:path'

import { socketTransport } from '@desktop/main/control/socket-transport.ts'
import { parseCtlArgs } from '@desktop/probes/ctl/args.ts'
import { CTL_COMMANDS } from '@desktop/probes/ctl/commands.ts'
import { createEngineClient, type EngineClient } from '@ipaforge/rpc'

const args = parseCtlArgs(process.argv.slice(2))
const socketPath =
  args.option('socket') ??
  process.env.IPAFORGE_CONTROL_SOCKET ??
  join(process.env.XDG_RUNTIME_DIR ?? '/tmp', 'ipaforge', 'control.sock')

const connectClient = (): Promise<EngineClient> =>
  new Promise((done, fail) => {
    const socket = connect(socketPath)
    socket.once('connect', () =>
      done(createEngineClient(socketTransport(socket)))
    )
    socket.once('error', (error) =>
      fail(
        new Error(
          'cannot reach IPAForge at ' +
            socketPath +
            ' (' +
            error.message +
            '). Is the app running?'
        )
      )
    )
  })

const main = async (): Promise<number> => {
  const command = CTL_COMMANDS[args.command]
  if (!command) {
    console.error(
      'usage: ctl ' +
        Object.keys(CTL_COMMANDS).join('|') +
        ' … (see scripts/ipaforge-ctl.ts)'
    )
    return 2
  }
  const client = await connectClient()
  const ok = await command({ client, args, json: args.flags.has('json') })

  return ok === false ? 1 : 0
}

try {
  process.exit(await main())
} catch (error) {
  const code = (error as { code?: unknown }).code
  const message = error instanceof Error ? error.message : String(error)
  console.error(typeof code === 'string' ? code + ': ' + message : message)
  process.exit(1)
}
