// The ipaforge-ctl command line: `<command> [args…] [--option value]… [--flag]…`. Options may repeat (`--answer`).
import type { CtlArgs } from '@desktop/probes/ctl/types.ts'

const FLAGS = new Set(['json', 'follow', 'update'])

export const parseCtlArgs = (argv: readonly string[]): CtlArgs => {
  const positional: string[] = []
  const options = new Map<string, string[]>()
  const flags = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }
    const name = arg.slice(2)
    if (FLAGS.has(name)) {
      flags.add(name)
      continue
    }
    i += 1
    options.set(name, [...(options.get(name) ?? []), argv[i] ?? ''])
  }
  const [command = 'help', ...rest] = positional

  return {
    command,
    rest,
    options,
    flags,
    option: (name) => options.get(name)?.at(-1)
  }
}

/** A value given on the command line: JSON when it parses (true, 3, ["a"]), else the text itself. */
export const parseValue = (raw: string): unknown => {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return raw
  }
}
