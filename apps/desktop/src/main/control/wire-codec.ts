// Fork: the control socket's message encoding. JSON with tags for what JSON can't carry but a MessagePort can: Maps,
// Sets, Dates, bytes, bigints, undefined array slots and Errors. It is plain text on purpose: the command line runs
// on the system's Node and the app on Electron's, and V8's own serializer is not readable across their versions.

const TAG = '$t'

type Tagged = { readonly [TAG]: string; readonly v?: unknown }

const isPlainObject = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value)

  return proto === Object.prototype || proto === null
}

const encodeEntries = (value: object): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, toWireJson(v)])
  )

/** A value the JSON text can hold, with each special value as `{ $t: kind, v }`. */
export const toWireJson = (value: unknown): unknown => {
  if (value === undefined) return { [TAG]: 'undefined' }
  if (typeof value === 'bigint') return { [TAG]: 'bigint', v: value.toString() }
  if (typeof value === 'function' || typeof value === 'symbol')
    throw new TypeError('functions and symbols cannot cross the control socket')
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(toWireJson)
  if (value instanceof Date) return { [TAG]: 'date', v: value.getTime() }
  if (value instanceof Uint8Array)
    return { [TAG]: 'bytes', v: Buffer.from(value).toString('base64') }
  if (value instanceof Map)
    return {
      [TAG]: 'map',
      v: [...value].map(([k, v]) => [toWireJson(k), toWireJson(v)])
    }
  if (value instanceof Set)
    return { [TAG]: 'set', v: [...value].map(toWireJson) }
  if (value instanceof Error)
    return {
      [TAG]: 'error',
      v: {
        ...encodeEntries(value),
        name: value.name,
        message: value.message,
        ...(value.cause === undefined ? {} : { cause: toWireJson(value.cause) })
      }
    }
  const encoded = encodeEntries(value)

  // An object that has its own `$t` key is wrapped, so it is never read as a tag.
  return Object.hasOwn(value, TAG) || !isPlainObject(value)
    ? { [TAG]: 'object', v: encoded }
    : encoded
}

const decodeObject = (
  value: Record<string, unknown>
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, fromWireJson(v)])
  )

const decodeError = (fields: Record<string, unknown>): Error => {
  const { message, name, ...rest } = decodeObject(fields)
  const error = new Error(typeof message === 'string' ? message : '')
  if (typeof name === 'string') error.name = name
  return Object.assign(error, rest)
}

const DECODERS: Readonly<Record<string, (v: unknown) => unknown>> = {
  undefined: () => undefined,
  bigint: (v) => BigInt(String(v)),
  date: (v) => new Date(Number(v)),
  bytes: (v) => new Uint8Array(Buffer.from(String(v), 'base64')),
  map: (v) =>
    new Map(
      (v as unknown[][]).map(([k, item]) => [
        fromWireJson(k),
        fromWireJson(item)
      ])
    ),
  set: (v) => new Set((v as unknown[]).map(fromWireJson)),
  error: (v) => decodeError(v as Record<string, unknown>),
  object: (v) => decodeObject(v as Record<string, unknown>)
}

/** The value `toWireJson` encoded. */
export const fromWireJson = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(fromWireJson)
  const tag = (value as Partial<Tagged>)[TAG]
  if (typeof tag === 'string') {
    const decode = DECODERS[tag]
    if (!decode) throw new TypeError(`unknown tag ${tag}`)
    return decode((value as Tagged).v)
  }
  return decodeObject(value as Record<string, unknown>)
}
