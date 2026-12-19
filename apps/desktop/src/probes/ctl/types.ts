import type { EngineClient } from '@ipaforge/rpc'

/** The parsed command line: the command, its positional arguments, `--name value` options and bare flags. */
export type CtlArgs = {
  readonly command: string
  readonly rest: readonly string[]
  readonly options: ReadonlyMap<string, readonly string[]>
  readonly flags: ReadonlySet<string>
  option(name: string): string | undefined
}

/** What every command works with: the client on the app's control socket and the command line. */
export type CtlContext = {
  readonly client: EngineClient
  readonly args: CtlArgs
  readonly json: boolean
}

/** A command; false means it ran but its run did not complete (exit status 1). */
export type CtlCommand = (ctx: CtlContext) => Promise<boolean | undefined>

/** A run started through the client. */
export type CtlRun = ReturnType<EngineClient['installApps']>

/** A line of the app's log, as the client reports it. */
export type CtlLogLine = {
  readonly level: string
  readonly scope?: string | undefined
  readonly msg: string
  readonly fields?: Readonly<Record<string, unknown>> | undefined
}

/** The installed apps one device query returns. */
export type CtlInstalledApps = Awaited<
  ReturnType<EngineClient['installedApps']>
>

/** The account and team a command acts for. */
export type CtlAccount = {
  readonly accountId: string
  readonly teamId?: string
}
