// Fork tool: copies the NOOP app's data off an iPhone over Wi-Fi, read-only. Nothing on the phone is changed.
//
//   pnpm --filter @ipaforge/desktop noop-pull --udid <UDID> --pairing <remote-pairing.plist> --dest <dir>
//                                             [--bundle <id>] [--keep 7]
//
// It opens the iOS 17.4+ tunnel with a remote pairing file (idevice/SideStore layout, the one IPAForge imports) and
// the classic pair record from usbmuxd, then reads NOOP's container through house_arrest:
//   * Library/Application Support/OpenWhoop/whoop.sqlite (+ -wal) → <dest>/db/<stamp>/, and <dest>/db/latest
//     points at the newest; the oldest beyond --keep are removed (on this computer only).
//   * Documents/RawArchive/* → <dest>/RawArchive/, copying only files whose size differs from the local copy.
// The container (not just Documents) needs a development-signed app, which a free Apple ID's signing is.
// Exit status 3 means the phone was not found on Wi-Fi (asleep, away): normal for a scheduled run.

import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile
} from 'node:fs/promises'
import { join } from 'node:path'

import { createMemorySecretStore } from '@desktop/main/adapters/memory-secret-store.ts'
import { createNodeUsbmuxTransport } from '@desktop/main/adapters/usbmux-transport.ts'
import { recordFrom } from '@desktop/main/import-remote-pairing.ts'
import { createProbeLogger } from '@desktop/probes/shared/logger.ts'
import {
  type AfcClient,
  createDeviceManager,
  serializeKnownDevices,
  WIFI_DEVICES_KEY
} from '@ipaforge/device'
import { ErrorCode, IPAForgeError } from '@ipaforge/kernel'

const DB_DIR = 'Library/Application Support/OpenWhoop'
const DB_FILES = ['whoop.sqlite', 'whoop.sqlite-wal']
const ARCHIVE_DIR = 'Documents/RawArchive'
const NOT_FOUND = 3

const option = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`)

  return i >= 0 ? process.argv[i + 1] : undefined
}

const required = (name: string): string => {
  const value = option(name)
  if (!value) throw new Error(`--${name} is required`)
  return value
}

const stampNow = (): string =>
  new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\..*/, '')
    .replace('T', '-')

const localSize = async (path: string): Promise<number | undefined> =>
  (await stat(path).catch(() => undefined))?.size

/** The installed NOOP's bundle ID: `--bundle`, else the one app whose ID starts with com.noopapp.noop. */
const noopBundle = async (ids: readonly string[]): Promise<string> => {
  const wanted = option('bundle')
  if (wanted) return wanted
  const found = ids.filter((id) => /^com\.noopapp\.noop\.[A-Z0-9]+$/.test(id))
  if (found.length !== 1)
    throw new Error(
      `expected one NOOP app, found: ${found.join(', ') || 'none'}`
    )
  return found[0] as string
}

const copyDatabase = async (
  afc: AfcClient,
  dest: string,
  keep: number
): Promise<string> => {
  const root = join(dest, 'db')
  const stamp = stampNow()
  const staging = join(root, `.${stamp}`)
  await mkdir(staging, { recursive: true })
  let bytes = 0
  for (const name of DB_FILES) {
    const remote = `${DB_DIR}/${name}`
    if (!(await afc.exists(remote))) continue
    const data = await afc.readFile(remote)
    await writeFile(join(staging, name), data)
    bytes += data.byteLength
  }
  if ((await localSize(join(staging, DB_FILES[0] as string))) === undefined)
    throw new Error(`no database at ${DB_DIR} in the app's container`)
  await rename(staging, join(root, stamp))
  await rm(join(root, 'latest'), { force: true })
  await symlink(stamp, join(root, 'latest'))
  const snapshots = (await readdir(root))
    .filter((n) => /^\d{8}-\d{6}$/.test(n))
    .sort()
  for (const old of snapshots.slice(0, Math.max(0, snapshots.length - keep)))
    await rm(join(root, old), { recursive: true, force: true })
  return `database ${(bytes / 1e6).toFixed(1)} MB → db/${stamp}`
}

const copyArchive = async (afc: AfcClient, dest: string): Promise<string> => {
  if (!(await afc.exists(ARCHIVE_DIR)))
    return 'raw archive: none on the phone yet'
  const local = join(dest, 'RawArchive')
  await mkdir(local, { recursive: true })
  let copied = 0
  let same = 0
  for (const name of await afc.readDir(ARCHIVE_DIR)) {
    if (name === '.' || name === '..') continue
    const remote = `${ARCHIVE_DIR}/${name}`
    const info = await afc.stat(remote)
    if (info.type !== 'file') continue
    if ((await localSize(join(local, name))) === info.size) {
      same += 1
      continue
    }
    const data = await afc.readFile(remote)
    await writeFile(join(local, `.${name}.part`), data)
    await rename(join(local, `.${name}.part`), join(local, name))
    copied += 1
  }
  return `raw archive: ${copied} file(s) copied, ${same} already here`
}

const main = async (): Promise<number> => {
  const udid = required('udid')
  const dest = required('dest')
  const keep = Number(option('keep') ?? 7)
  const secrets = createMemorySecretStore()
  await secrets.set(
    `remote-pairing/${udid}`,
    recordFrom(new Uint8Array(await readFile(required('pairing'))))
  )
  await secrets.set(WIFI_DEVICES_KEY, serializeKnownDevices([{ udid }]))
  const manager = createDeviceManager({
    transport: createNodeUsbmuxTransport(),
    secrets,
    logger: createProbeLogger()
  })
  const found = await manager.discoverNetwork()
  if (!found.some((d) => d.udid === udid)) {
    console.log(
      'phone not found on Wi-Fi (it must be awake on the same network)'
    )
    return NOT_FOUND
  }
  const handle = await manager.open(udid, { route: 'wifi-tunnel' })
  try {
    const bundle = await noopBundle(
      (await handle.listApps('User')).map((app) => app.bundleId)
    )
    const afc = await handle.openAppFiles(bundle, 'container')
    try {
      console.log(await copyDatabase(afc, dest, keep))
      console.log(await copyArchive(afc, dest))
    } finally {
      await afc.close()
    }
  } finally {
    await handle.close()
  }
  return 0
}

try {
  process.exit(await main())
} catch (error) {
  if (error instanceof IPAForgeError) {
    console.error(`${error.code}: ${error.message}`, error.data ?? '')
    if (error.code === ErrorCode.DeviceNotFound) process.exit(NOT_FOUND)
  } else console.error(error)
  process.exit(1)
}
