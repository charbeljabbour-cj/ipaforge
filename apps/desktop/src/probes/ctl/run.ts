// Follows a run started through the control socket: step lines (or raw events with --json), and its prompts, which
// are answered from `--answer KIND=VALUE`, else on the terminal, else declined so the run stops instead of waiting.
import { createInterface } from 'node:readline/promises'

import { parseValue } from '@desktop/probes/ctl/args.ts'
import type { CtlContext, CtlRun } from '@desktop/probes/ctl/types.ts'
import type { PromptRequest, RunEvent } from '@ipaforge/installer'

export const printJson = (value: unknown): void => {
  console.log(
    JSON.stringify(
      value,
      (_key, v: unknown) => (v instanceof Map ? Object.fromEntries(v) : v),
      2
    )
  )
}

const presetAnswers = (ctx: CtlContext): Map<string, unknown> =>
  new Map(
    (ctx.args.options.get('answer') ?? []).map((pair) => {
      const at = pair.indexOf('=')

      return [pair.slice(0, at), parseValue(pair.slice(at + 1))] as const
    })
  )

/** Asks on the terminal; nothing when there is none or the answer is empty. */
const askTerminal = async (
  request: PromptRequest
): Promise<string | undefined> => {
  if (!process.stdin.isTTY) return undefined
  console.log('\nIPAForge asks: ' + request.kind)
  if (request.data !== undefined) printJson(request.data)
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const line = (await rl.question('answer (empty declines): ')).trim()

    return line === '' ? undefined : line
  } finally {
    rl.close()
  }
}

const answerPrompt = async (
  handle: CtlRun,
  request: PromptRequest,
  preset: Map<string, unknown>
): Promise<void> => {
  if (preset.has(request.kind)) {
    handle.answer(preset.get(request.kind))
    return
  }
  const line = await askTerminal(request)
  if (line === undefined) {
    console.log(
      'declined ' + request.kind + ' (pass --answer ' + request.kind + '=VALUE)'
    )
    handle.decline()
    return
  }
  handle.answer(parseValue(line))
}

const describe = (event: RunEvent): string | undefined => {
  if (event.type === 'step-started') {
    const position = String(event.index + 1) + '/' + String(event.total)

    return '[' + position + '] ' + event.stepId
  }
  if (event.type === 'step-retrying')
    return '    retrying ' + event.stepId + ' (' + (event.code ?? 'error') + ')'
  if (event.type === 'step-detail') return '    ' + JSON.stringify(event.detail)
  if (event.type === 'step-failed')
    return '    failed: ' + event.error.code + ' ' + event.error.message
  return undefined
}

/** Prints the run as it goes and answers its prompts; true when it completed. */
export const followRun = async (
  ctx: CtlContext,
  handle: CtlRun
): Promise<boolean> => {
  const preset = presetAnswers(ctx)
  handle.subscribe((event) => {
    if (event.type === 'prompt') {
      void answerPrompt(handle, event.request, preset)
      return
    }
    if (ctx.json) {
      printJson(event)
      return
    }
    const line = describe(event)
    if (line) console.log(line)
  })
  const result = await handle.result
  if (ctx.json) printJson(result)
  else if (result.status === 'completed') console.log('done')
  else if (result.status === 'failed')
    console.log(
      'failed at ' +
        result.failedStep +
        ': ' +
        result.error.code +
        ' ' +
        result.error.message
    )
  else console.log('cancelled')
  return result.status === 'completed'
}
