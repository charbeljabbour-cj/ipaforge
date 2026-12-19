// Fork: the RPC Transport over a Unix domain socket, for the control socket (`serve-control.ts`) and its command line
// (`scripts/ipaforge-ctl.ts`). Each message is one frame: a 4-byte big-endian length, then the message as UTF-8 JSON
// in the tagged form of `wire-codec.ts`, which keeps what a MessagePort keeps (Maps, Dates, bytes) and refuses
// functions the same way.
import type { Socket } from 'node:net'

import { fromWireJson, toWireJson } from '@desktop/main/control/wire-codec.ts'
import type { Transport } from '@ipaforge/rpc'

const HEADER_BYTES = 4
/** A frame larger than this ends the connection: the peer is not speaking this protocol. */
export const MAX_FRAME_BYTES = 64 * 1024 * 1024

/** Splits a byte stream into frames; returns the payloads completed by `chunk`. */
export const createFrameReader = () => {
  let buffer: Buffer = Buffer.alloc(0)

  return (chunk: Buffer): Buffer[] => {
    buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk])
    const frames: Buffer[] = []
    while (buffer.length >= HEADER_BYTES) {
      const length = buffer.readUInt32BE(0)
      if (length > MAX_FRAME_BYTES)
        throw new Error(`frame of ${length} bytes is over the limit`)
      if (buffer.length < HEADER_BYTES + length) break
      frames.push(buffer.subarray(HEADER_BYTES, HEADER_BYTES + length))
      buffer = buffer.subarray(HEADER_BYTES + length)
    }
    return frames
  }
}

export const encodeFrame = (message: unknown): Buffer => {
  const body = Buffer.from(JSON.stringify(toWireJson(message)), 'utf8')
  const header = Buffer.alloc(HEADER_BYTES)
  header.writeUInt32BE(body.length, 0)
  return Buffer.concat([header, body])
}

export const socketTransport = (socket: Socket): Transport => {
  const messageListeners = new Set<(message: unknown) => void>()
  const closeListeners = new Set<() => void>()
  const read = createFrameReader()
  let closed = false

  const finish = (): void => {
    if (closed) return
    closed = true
    for (const listener of [...closeListeners]) listener()
  }

  socket.on('data', (chunk: Buffer) => {
    let frames: Buffer[]
    try {
      frames = read(chunk)
    } catch {
      socket.destroy()
      return
    }
    for (const frame of frames) {
      let message: unknown
      try {
        message = fromWireJson(JSON.parse(frame.toString('utf8')))
      } catch {
        socket.destroy()
        return
      }
      for (const listener of [...messageListeners]) listener(message)
    }
  })
  socket.on('close', finish)
  socket.on('error', () => socket.destroy())

  return {
    send: (message) => {
      if (closed) throw new Error('the control socket is closed')
      socket.write(encodeFrame(message))
    },
    onMessage: (listener) => {
      messageListeners.add(listener)
      return () => messageListeners.delete(listener)
    },
    onClose: (listener) => {
      closeListeners.add(listener)
      return () => closeListeners.delete(listener)
    },
    close: () => {
      socket.end()
      finish()
    }
  }
}
