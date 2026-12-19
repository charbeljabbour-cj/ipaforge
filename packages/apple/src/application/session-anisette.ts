// Apple ties a session to the machine identity it was created with (the anisette server's provisioning). Requests
// made with the session (app tokens, developer services) therefore use that server.
//
// Fork: that server alone. Falling over to another one mid-run sends a second machine identity with the same
// session, which Apple answers with 1100 ("Your session has expired"). When the session's server is down, the
// session is treated as expired instead: the next resume signs in again (saved password) on a server that works,
// and the run that follows keeps to that server.

import type { AnisetteService } from '@apple/application/types.ts'
import type { AnisetteData, AppleSession } from '@apple/domain/types.ts'
import { ErrorCode, IPAForgeError } from '@ipaforge/kernel'

const serverGone = (
  session: AppleSession,
  reason: string,
  cause?: unknown
): IPAForgeError =>
  new IPAForgeError(ErrorCode.SessionExpired, {
    message: `the session's anisette server ${reason}: sign in again on one that works`,
    data: { request: 'anisette', server: session.anisetteServer },
    ...(cause === undefined ? {} : { cause })
  })

export const anisetteForSession = async (
  anisette: AnisetteService,
  session: AppleSession
): Promise<AnisetteData> => {
  const server = (await anisette.servers()).find(
    (candidate) => candidate.name === session.anisetteServer
  )
  if (!server) throw serverGone(session, 'is no longer listed')
  try {
    return await anisette.get({ only: server })
  } catch (error) {
    if (
      error instanceof IPAForgeError &&
      error.code === ErrorCode.AnisetteUnavailable
    )
      throw serverGone(session, 'is not answering', error)
    throw error
  }
}
