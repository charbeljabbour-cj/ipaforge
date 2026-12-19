// Local addition: imports a remote pairing made by another tool, so the Wi-Fi tunnel can use it. iOS 27 starts
// remote pairing from the device (Settings › Developer › Paired Computers, picking a `_remotepairing-pairable-host`),
// which IPAForge can't host yet; idevice_pair can, and saves SideStore's `PairingFile_RemoteRP.plist` layout
// (alt_irk, identifier, private_key, public_key).
//
// Drop it as `<dataDir>/import/remote-pairing-<UDID>.plist`: it is read at startup, saved to the secret store under
// `remote-pairing/<UDID>`, and deleted. Such a file holds none of the device's identity, so the record gets an
// all-zero device key, which pair-verify takes as "device identity unknown" (see pair-verify.ts).
import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import {
  isPlistDict,
  type Logger,
  parsePlist,
  type SecretStore,
  toBase64,
  utf8Encode
} from '@ipaforge/kernel'

const FILE_PATTERN = /^remote-pairing-([A-Za-z0-9-]{1,64})\.plist$/

const bytesAt = (
  dict: Record<string, unknown>,
  key: string,
  length: number
): Uint8Array => {
  const value = dict[key]
  if (!(value instanceof Uint8Array) || value.byteLength !== length)
    throw new Error(`${key} is missing or not ${length} bytes`)
  return value
}

/** The secret-store record for a remote pairing file in idevice/SideStore layout. */
export const recordFrom = (bytes: Uint8Array): Uint8Array => {
  const dict = parsePlist(bytes)
  if (!isPlistDict(dict)) throw new Error('not a plist dict')
  const identifier = dict.identifier
  if (typeof identifier !== 'string' || identifier.length === 0)
    throw new Error('identifier is missing')

  return utf8Encode(
    JSON.stringify({
      identifier,
      publicKey: toBase64(bytesAt(dict, 'public_key', 32)),
      privateKey: toBase64(bytesAt(dict, 'private_key', 32)),
      deviceIdentifier: 'unknown',
      devicePublicKey: toBase64(new Uint8Array(32)),
      altIrk: toBase64(bytesAt(dict, 'alt_irk', 16))
    })
  )
}

export const importRemotePairings = async (
  dataDir: string,
  secrets: SecretStore,
  logger: Logger
): Promise<void> => {
  const folder = join(dataDir, 'import')
  const names = await readdir(folder).catch(() => [] as string[])
  for (const name of names) {
    const udid = FILE_PATTERN.exec(name)?.[1]
    if (!udid) continue
    const path = join(folder, name)
    try {
      await secrets.set(
        `remote-pairing/${udid}`,
        recordFrom(new Uint8Array(await readFile(path)))
      )
      await rm(path)
      logger.info('imported a remote pairing', { device: udid.slice(-4) })
    } catch (error) {
      logger.warn('could not import a remote pairing', {
        file: name,
        cause: error instanceof Error ? error.message : String(error)
      })
    }
  }
}
