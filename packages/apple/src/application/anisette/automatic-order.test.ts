import { describe, expect, it } from 'vitest'

import { automaticOrder } from '@apple/application/anisette/automatic-order.ts'
import type { AnisetteServer } from '@apple/domain/types.ts'

const server = (name: string, kind?: number): AnisetteServer =>
  kind === undefined
    ? { name, address: `https://${name}.example` }
    : { name, address: `https://${name}.example`, kind }

const android = server('android', 0)
const windows = server('windows', 1)
const mac = server('mac', 2)
const mac2 = server('mac2', 2)
const backup = server('backup')

describe('automaticOrder', () => {
  it('tries macOS ADI servers, then Windows ones, then unranked, and never the older kind', () => {
    const order = automaticOrder({
      custom: [],
      all: [android, windows, mac, backup, mac2]
    })
    expect(order.map((s) => s.name)).toEqual([
      'mac',
      'mac2',
      'windows',
      'backup'
    ])
  })

  it("puts the preferred, the user's own and the last that worked first", () => {
    const own = server('own')
    const order = automaticOrder({
      preferred: windows,
      custom: [own],
      all: [android, windows, mac, mac2],
      lastGood: mac2.address
    })
    expect(order.map((s) => s.name)).toEqual(['windows', 'own', 'mac2', 'mac'])
  })

  it('skips an older-kind server even when it was preferred or last worked', () => {
    const order = automaticOrder({
      preferred: android,
      custom: [],
      all: [android, mac],
      lastGood: android.address
    })
    expect(order).toEqual([mac])
  })
})
