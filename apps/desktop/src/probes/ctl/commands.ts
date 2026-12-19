// The ipaforge-ctl commands. Each one is a thin use of the EngineClient: the same calls the window makes.
import { resolve } from 'node:path'

import { followRun, printJson } from '@desktop/probes/ctl/run.ts'
import type {
  CtlAccount,
  CtlCommand,
  CtlContext,
  CtlInstalledApps,
  CtlLogLine
} from '@desktop/probes/ctl/types.ts'

/** The account (`--account` id or Apple ID, else the first saved) and its team (`--team`, else its chosen one). */
const pickAccount = async ({
  client,
  args
}: CtlContext): Promise<CtlAccount> => {
  const accounts = await client.listAccounts()
  const wanted = args.option('account')
  const account = wanted
    ? accounts.find((a) => a.id === wanted || a.appleId === wanted)
    : accounts[0]
  if (!account)
    throw new Error(
      wanted
        ? 'no saved account ' + wanted
        : 'no Apple ID is signed in to IPAForge'
    )
  const teamId =
    args.option('team') ??
    account.teamId ??
    (await client.listTeams(account.id))[0]?.id

  return teamId ? { accountId: account.id, teamId } : { accountId: account.id }
}

/** `--udid`, else the only device IPAForge sees (on a cable or on Wi-Fi). */
const pickDevice = async ({ client, args }: CtlContext): Promise<string> => {
  const wanted = args.option('udid')
  if (wanted) return wanted
  const udids = [...new Set((await client.listDevices()).map((d) => d.udid))]
  const [only] = udids
  if (udids.length === 1 && only) return only
  if (udids.length === 0)
    throw new Error('no device: unlock it on the same Wi-Fi, or plug it in')
  throw new Error('several devices; pass --udid (' + udids.join(', ') + ')')
}

const allTeamIds = async ({ client }: CtlContext): Promise<string[]> => {
  const ids = new Set<string>()
  for (const account of await client.listAccounts())
    for (const team of await client.listTeams(account.id)) ids.add(team.id)
  return [...ids]
}

const appsOn = async (
  ctx: CtlContext,
  udid: string
): Promise<CtlInstalledApps> =>
  ctx.client.installedApps({ udid, teamIds: await allTeamIds(ctx) })

const originOf = (app: CtlInstalledApps[number]): string => {
  if (app.record) return 'refreshable'
  if (app.marker) return 'IPAForge, another computer'
  return 'other'
}

const printApps = (ctx: CtlContext, apps: CtlInstalledApps): void => {
  if (ctx.json) {
    printJson(apps)
    return
  }
  for (const app of apps) {
    const expires = app.expiresAt
      ? app.expiresAt.toISOString().replace('T', ' ').slice(0, 16)
      : '—'
    const gone = app.profileGone ? ' (profile gone)' : ''
    console.log(
      [
        app.name.padEnd(24),
        app.bundleId.padEnd(44),
        (app.version ?? '').padEnd(10),
        'expires ' + expires + gone,
        '[' + originOf(app) + ']'
      ].join(' ')
    )
  }
}

const showLog = (entry: CtlLogLine): void => {
  const fields =
    entry.fields && Object.keys(entry.fields).length > 0
      ? ' ' + JSON.stringify(entry.fields)
      : ''
  console.log(
    '[' + entry.level + '] ' + (entry.scope ?? '') + ' ' + entry.msg + fields
  )
}

const accounts: CtlCommand = async (ctx) => {
  const list = await ctx.client.listAccounts()
  if (ctx.json) {
    printJson(list)
    return undefined
  }
  for (const account of list) {
    const teams = (await ctx.client.listTeams(account.id)).map(
      (t) => t.name + ' ' + t.id + (t.isFree ? ' (free)' : '')
    )
    console.log(
      account.appleId + '  id ' + account.id + '  teams: ' + teams.join(', ')
    )
  }
  return undefined
}

const devices: CtlCommand = async (ctx) => {
  const list = await ctx.client.listDevices()
  if (ctx.json) printJson(list)
  else
    for (const d of list)
      console.log(d.udid + '  ' + d.connectionType + '  ' + (d.address ?? ''))
  return undefined
}

const status: CtlCommand = async (ctx) => {
  await accounts(ctx)
  await devices(ctx)
  const udids = new Set((await ctx.client.listDevices()).map((d) => d.udid))
  for (const udid of udids) {
    console.log('\napps on ' + udid + ':')
    printApps(ctx, await appsOn(ctx, udid))
  }
  return undefined
}

const apps: CtlCommand = async (ctx) => {
  printApps(ctx, await appsOn(ctx, await pickDevice(ctx)))
  return undefined
}

const plan: CtlCommand = async (ctx) => {
  const [path] = ctx.args.rest
  if (!path) throw new Error('usage: plan <file.ipa>')
  const result = await ctx.client.planInstall({
    udid: await pickDevice(ctx),
    ...(await pickAccount(ctx)),
    source: { kind: 'file', path: resolve(path) }
  })
  if (ctx.json) {
    printJson(result)
    return undefined
  }
  const { app } = result.inspection
  console.log(
    app.name +
      ' ' +
      (app.version ?? '') +
      ' → ' +
      result.identity.newMainBundleId
  )
  console.log(
    result.installedVersion
      ? 'updates the installed ' + result.installedVersion + ' (keeps its data)'
      : 'a new install'
  )
  if (result.compatibility)
    console.log('cannot run on the device: ' + result.compatibility.code)
  return undefined
}

const install: CtlCommand = async (ctx) => {
  if (ctx.args.rest.length === 0) throw new Error('usage: install <file.ipa…>')
  const udid = await pickDevice(ctx)
  const account = await pickAccount(ctx)
  const sources = []
  for (const path of ctx.args.rest.map((p) => resolve(p))) {
    const preview = await ctx.client.planInstall({
      udid,
      ...account,
      source: { kind: 'file', path }
    })
    const installed = preview.installedVersion
    const { app } = preview.inspection
    console.log(
      app.name +
        ': ' +
        (installed
          ? 'update ' + installed + ' → ' + (app.version ?? '?')
          : 'new install') +
        ' (' +
        preview.identity.newMainBundleId +
        ')'
    )
    if (ctx.args.flags.has('update') && !installed)
      throw new Error(
        path + ' would be a new install, not an update (--update)'
      )
    // An update names the app it replaces, so a different IPA under the same name is refused.
    sources.push(
      installed
        ? { kind: 'file' as const, path, replaces: app.identifier }
        : { kind: 'file' as const, path }
    )
  }
  return followRun(
    ctx,
    ctx.client.installApps({ udid, ...account, apps: sources })
  )
}

const refresh: CtlCommand = async (ctx) => {
  const udid = await pickDevice(ctx)
  const account = await pickAccount(ctx)
  const bundleIds =
    ctx.args.rest.length > 0
      ? [...ctx.args.rest]
      : (await appsOn(ctx, udid)).filter((a) => a.record).map((a) => a.bundleId)
  if (bundleIds.length === 0)
    throw new Error('nothing IPAForge installed on this device to refresh')
  const decisions = await ctx.client.refreshPlan({
    udid,
    ...account,
    bundleIds
  })
  for (const d of decisions)
    console.log(
      d.bundleId +
        ': ' +
        (d.kind === 'profile'
          ? 'new profile'
          : 'sign and install again, ' + d.reason)
    )
  return followRun(
    ctx,
    ctx.client.refreshApps({
      udid,
      ...account,
      profiles: decisions
        .filter((d) => d.kind === 'profile')
        .map((d) => d.bundleId),
      apps: decisions
        .filter((d) => d.kind === 'reinstall')
        .map((d) => ({ kind: 'installed' as const, bundleId: d.bundleId }))
    })
  )
}

const logs: CtlCommand = async (ctx) => {
  const text = ctx.args.option('grep')
  const page = await ctx.client.logs.page({
    limit: Number(ctx.args.option('limit') ?? '50'),
    ...(text ? { text } : {})
  })
  for (const entry of page.entries) showLog(entry)
  if (!ctx.args.flags.has('follow')) return undefined
  ctx.client.logs.watch((entry) => {
    if (
      !text ||
      JSON.stringify(entry).toLowerCase().includes(text.toLowerCase())
    )
      showLog(entry)
  })
  await new Promise<never>(() => undefined)
  return undefined
}

/** Resolves `a.b.c` on the client; returns the method's owner too, so it is called with the right `this`. */
const resolveMethod = (
  root: unknown,
  path: string
): { owner: unknown; fn: unknown } => {
  const parts = path.split('.')
  const name = parts.pop() ?? ''
  const owner = parts.reduce<unknown>(
    (at, part) =>
      at !== null && typeof at === 'object'
        ? (at as Readonly<Record<string, unknown>>)[part]
        : undefined,
    root
  )
  const fn =
    owner !== null && typeof owner === 'object'
      ? (owner as Readonly<Record<string, unknown>>)[name]
      : undefined
  return { owner, fn }
}

/** Any EngineClient method by name (dotted for nested ones, e.g. `logs.setLevel`), its arguments as JSON. */
const call: CtlCommand = async (ctx) => {
  const [method, ...json] = ctx.args.rest
  const { owner, fn } =
    method === undefined
      ? { owner: undefined, fn: undefined }
      : resolveMethod(ctx.client, method)
  if (typeof fn !== 'function')
    throw new Error(
      'usage: call <method> [json…]; unknown method ' + (method ?? '')
    )
  const result: unknown = await (
    fn as (...input: unknown[]) => Promise<unknown>
  ).apply(
    owner,
    json.map((j) => JSON.parse(j) as unknown)
  )
  printJson(result)
  return undefined
}

export const CTL_COMMANDS: Readonly<Record<string, CtlCommand>> = {
  status,
  accounts,
  devices,
  apps,
  plan,
  install,
  refresh,
  logs,
  call
}
