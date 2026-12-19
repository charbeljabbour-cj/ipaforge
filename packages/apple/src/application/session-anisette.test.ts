import { describe, expect, it, vi } from 'vitest'

import { anisetteForSession } from '@apple/application/session-anisette.ts'
import type { AnisetteService } from '@apple/application/types.ts'
import type {
  AnisetteData,
  AnisetteServer,
  AppleSession
} from '@apple/domain/types.ts'
import { ErrorCode, IPAForgeError } from '@ipaforge/kernel'

const own: AnisetteServer = {
  name: 'Own',
  address: 'https://own.example',
  kind: 2
}
const other: AnisetteServer = {
  name: 'Other',
  address: 'https://other.example',
  kind: 2
}
const session = { anisetteServer: 'Own' } as AppleSession
const data = { server: 'Own' } as unknown as AnisetteData

const service = (get: AnisetteService['get']) =>
  ({
    servers: async () => [other, own],
    get: vi.fn(get)
  }) as unknown as AnisetteService & {
    get: ReturnType<typeof vi.fn>
  }

describe('anisetteForSession', () => {
  it("asks the session's own server only, never another", async () => {
    const anisette = service(async () => data)
    expect(await anisetteForSession(anisette, session)).toBe(data)
    expect(anisette.get).toHaveBeenCalledWith({ only: own })
  })

  it('treats a server that is down as an expired session, so the next resume signs in again', async () => {
    const anisette = service(async () => {
      throw new IPAForgeError(ErrorCode.AnisetteUnavailable)
    })
    await expect(anisetteForSession(anisette, session)).rejects.toMatchObject({
      code: ErrorCode.SessionExpired,
      data: { request: 'anisette', server: 'Own' }
    })
  })

  it('treats a server that left the list the same way', async () => {
    const anisette = service(async () => data)
    await expect(
      anisetteForSession(anisette, { anisetteServer: 'Gone' } as AppleSession)
    ).rejects.toMatchObject({ code: ErrorCode.SessionExpired })
    expect(anisette.get).not.toHaveBeenCalled()
  })

  it('passes other failures through unchanged', async () => {
    const boom = new IPAForgeError(ErrorCode.AppleProtocolError)
    const anisette = service(async () => {
      throw boom
    })
    await expect(anisetteForSession(anisette, session)).rejects.toBe(boom)
  })
})
