import { mkdtemp, rm, stat } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { serveControl } from '@desktop/main/control/serve-control.ts'
import {
  createFrameReader,
  encodeFrame,
  MAX_FRAME_BYTES,
  socketTransport
} from '@desktop/main/control/socket-transport.ts'
import type { Engine } from '@ipaforge/installer'
import { silentLogger } from '@ipaforge/kernel'

const dirs: string[] = []
const tempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ipaforge-ctl-'))
  dirs.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true })
})

describe('frames', () => {
  it('reassembles frames split and joined across chunks', () => {
    const read = createFrameReader()
    const both = Buffer.concat([encodeFrame({ a: 1 }), encodeFrame('two')])
    expect(read(both.subarray(0, 3))).toEqual([])
    const frames = [...read(both.subarray(3, 20)), ...read(both.subarray(20))]
    expect(frames).toHaveLength(2)
  })

  it('refuses a frame over the limit', () => {
    const header = Buffer.alloc(4)
    header.writeUInt32BE(MAX_FRAME_BYTES + 1, 0)
    expect(() => createFrameReader()(header)).toThrow(/over the limit/)
  })
})

describe('socketTransport', () => {
  it('carries what a MessagePort carries, both ways, and reports the close', async () => {
    const path = join(await tempDir(), 's.sock')
    const accepted = new Promise<Socket>((done) => {
      const server = createServer(done)
      server.listen(path)
    })
    const client = socketTransport(connect(path))
    const server = socketTransport(await accepted)
    const message = {
      when: new Date(0),
      bytes: new Uint8Array([1, 2, 3]),
      map: new Map([['k', 1]]),
      none: undefined
    }
    const received = new Promise((done) => server.onMessage(done))
    client.send(message)
    expect(await received).toEqual(message)
    const back = new Promise((done) => client.onMessage(done))
    server.send({ ok: true })
    expect(await back).toEqual({ ok: true })
    const closed = new Promise<void>((done) => server.onClose(done))
    client.close()
    await closed
    expect(() => client.send('late')).toThrow(/closed/)
  })
})

describe('serveControl', () => {
  it('makes a socket only this user can reach', async () => {
    const dir = await tempDir()
    const path = join(dir, 'control', 'control.sock')
    const server = await serveControl({
      engine: {} as Engine,
      resolveIpa: () => Promise.reject(new Error('unused')),
      logger: silentLogger,
      path
    })
    try {
      expect((await stat(join(dir, 'control'))).mode & 0o777).toBe(0o700)
      expect((await stat(path)).mode & 0o777).toBe(0o600)
    } finally {
      server.close()
    }
  })
})

describe('wire codec', () => {
  it('round-trips what a MessagePort carries', async () => {
    const { fromWireJson, toWireJson } = await import(
      '@desktop/main/control/wire-codec.ts'
    )
    const cause = new Error('inner')
    const error = Object.assign(new Error('outer', { cause }), {
      code: 'device.not_found',
      data: { udid: 'x' }
    })
    const value = {
      date: new Date(5),
      bytes: new Uint8Array([0, 255]),
      map: new Map<unknown, unknown>([[1, new Set(['a'])]]),
      big: 12n,
      list: [undefined, null, 'x'],
      tricky: { $t: 'date', v: 1 },
      error
    }
    const back = fromWireJson(
      JSON.parse(JSON.stringify(toWireJson(value)))
    ) as typeof value
    expect(back.date).toEqual(new Date(5))
    expect(back.bytes).toEqual(new Uint8Array([0, 255]))
    expect(back.map).toEqual(new Map([[1, new Set(['a'])]]))
    expect(back.big).toBe(12n)
    expect(back.list).toEqual([undefined, null, 'x'])
    expect(back.tricky).toEqual({ $t: 'date', v: 1 })
    expect(back.error).toBeInstanceOf(Error)
    expect(back.error.message).toBe('outer')
    expect((back.error as unknown as { code: string }).code).toBe(
      'device.not_found'
    )
    expect((back.error.cause as Error).message).toBe('inner')
  })

  it('refuses functions, as structured clone does', async () => {
    const { toWireJson } = await import('@desktop/main/control/wire-codec.ts')
    expect(() => toWireJson({ f: () => 1 })).toThrow(TypeError)
  })
})
