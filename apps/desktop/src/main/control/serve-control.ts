// Fork: serves the Engine on a Unix domain socket, so a command line (`scripts/ipaforge-ctl.ts`) can do anything the
// window can, with the window's signed-in accounts, certificates and devices. Every connection gets its own rpc
// server, exactly as a window load does; closing the connection cancels its runs.
//
// Access is the socket's: it lives in a folder only this user can enter (0700) and is itself 0600, so only processes
// running as this user can connect. They could already read IPAForge's data folder and keychain entry. There are no
// file dialogs on this channel: IPAs are named by absolute path, which the resolver only accepts for `.ipa` files.
import { chmod, mkdir, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import { dirname, join } from 'node:path'

import { socketTransport } from '@desktop/main/control/socket-transport.ts'
import type { Engine } from '@ipaforge/installer'
import type { Logger } from '@ipaforge/kernel'
import { createRpcServer, type LogSource, type ResolveIpa } from '@ipaforge/rpc'

export type ControlServerDeps = {
  readonly engine: Engine
  readonly resolveIpa: ResolveIpa
  readonly logs?: LogSource
  readonly logger: Logger
  readonly path: string
}

/** Where the control socket lives: `$XDG_RUNTIME_DIR/ipaforge/control.sock`, else in the app's data folder. */
export const controlSocketPath = (
  env: NodeJS.ProcessEnv,
  dataDir: string
): string =>
  env.IPAFORGE_CONTROL_SOCKET ??
  (env.XDG_RUNTIME_DIR
    ? join(env.XDG_RUNTIME_DIR, 'ipaforge', 'control.sock')
    : join(dataDir, 'control', 'control.sock'))

export const serveControl = async ({
  engine,
  resolveIpa,
  logs,
  logger,
  path
}: ControlServerDeps): Promise<Server> => {
  const folder = dirname(path)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await chmod(folder, 0o700)
  // A socket left by a crashed run would refuse the bind.
  await rm(path, { force: true })
  let connections = 0
  const server = createServer((socket) => {
    connections += 1
    const id = connections
    createRpcServer({
      engine,
      transport: socketTransport(socket),
      resolveIpa,
      logger,
      ...(logs ? { logs } : {})
    })
    logger.info('control connection opened', { connection: id })
    socket.on('close', () =>
      logger.info('control connection closed', { connection: id })
    )
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, () => {
      server.off('error', reject)
      resolve()
    })
  })
  await chmod(path, 0o600)
  logger.info('control socket listening', { path })
  return server
}
