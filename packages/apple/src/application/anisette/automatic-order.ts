// Fork: the order Automatic tries anisette servers in. Since late 2026 Apple refuses to provision machines from the
// Android ADI libraries (finishMachineProvisioning answers 401), so servers SideStore's list marks as the older kind
// (0) are left out, and macOS ADI servers (2) go before Windows ADI ones (1). Servers without a kind (added by the
// user, or IPAForge's built-in backup) keep their place after the ranked list ones.
import { dedupe } from '@apple/application/anisette/server-list.ts'
import type { AnisetteServer } from '@apple/domain/types.ts'

export const LEGACY_KIND = 0
const MACOS_KIND = 2
const WINDOWS_KIND = 1

const rank = (server: AnisetteServer): number => {
  if (server.kind === MACOS_KIND) return 0
  if (server.kind === WINDOWS_KIND) return 1
  return 2
}

/** Whether Automatic may use the server at all. */
export const isProvisionable = (server: AnisetteServer): boolean =>
  server.kind !== LEGACY_KIND

export type AutomaticOrderInput = {
  readonly preferred?: AnisetteServer | undefined
  readonly custom: readonly AnisetteServer[]
  readonly all: readonly AnisetteServer[]
  /** The address of the last server that worked. */
  readonly lastGood?: string | undefined
}

/** The preferred server, the user's own, the last that worked, then macOS before Windows ADI; never the older kind. */
export const automaticOrder = ({
  preferred,
  custom,
  all,
  lastGood
}: AutomaticOrderInput): AnisetteServer[] => {
  const usable = all.filter(isProvisionable)
  // Array.prototype.sort is stable, so servers of one rank keep the list's order.
  const ranked = [...usable].sort((a, b) => rank(a) - rank(b))

  return dedupe([
    ...(preferred && isProvisionable(preferred) ? [preferred] : []),
    ...custom,
    ...usable.filter((server) => server.address === lastGood),
    ...ranked
  ])
}
