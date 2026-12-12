import { expect, mock, test } from 'claude-code/testing'

import type { Past } from '../types'
import { classify, estimate, familyOf, levelOf, modelName, suggest, switchCost } from './register'

const BAND = {
  plugin: 'jak-turnmeter',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 20,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
    rows: [],
  },
} as const

const PANE = {
  plugin: 'jak-turnmeter',
  component: 'Pane',
  requestId: 'jak-turnmeter-turns',
  props: {
    title: 'Turns',
    isFocused: false,
    bodyColumns: 70,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

// The kit raises prompt.change, though its typings leave it off a test's $.
type Box = { change: (e: { text: string; cursor: number; origin: { kind: 'history' | 'clear' } }) => Promise<unknown> }
/** Puts a draft in the box as a recall does, or empties it as a clear does, and waits out the typing pause. */
const put = async ($: { prompt: unknown }, clock: { advance: (ms: number) => Promise<unknown> }, text: string) => {
  await ($.prompt as Box).change({ text, cursor: text.length, origin: { kind: text ? 'history' : 'clear' } })
  await clock.advance(250)
}
const NONE = /^pre\s+-\s+-\s+-\s+-\s*$/

const USAGE = { input_tokens: 5000, output_tokens: 3000, cache_read_input_tokens: 70000, cache_creation_input_tokens: 7000, model: 'claude-sonnet-5-5' }
const MIX = { input: 0.003, write: 0.04, read: 0.95, output: 0.007 }
const turn = (kind: Past['kind'], steps: number, more: Partial<Past> = {}): Past => ({
  kind,
  level: 'easy',
  steps,
  ctx: 60000,
  prompt: 10,
  tokens: steps * 62000,
  seconds: steps * 2,
  mix: MIX,
  at: 1,
  ...more,
})

test('a draft shows an estimate; a finished turn shows its actuals and is kept to learn from', async ($, on) => {
  const clock = mock.clock(on)
  let usd = 0.1
  const stored: Record<string, unknown> = {}
  on('store.get', () => ({ value: undefined }))
  on('store.set', (_, e) => {
    stored[e.key] = e.value
    return { value: { isSet: true, version: 1 } }
  })
  on('command.register', () => ({ value: { command: 'turnmeter' } }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 30000, window: 200000 }, rateLimits: [], cost: { usd } } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.change', (_, e) => ({ text: e.text }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' as const, usage: null }
  })
  on('turn.complete', () => ({ text: 'done', reason: 'answer' }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: 'sonnet 5.5' }))?.text).toBe('sonnet 5.5')
  expect(await band.find({ type: 'Button', key: 'ai' })).toBeTruthy()

  await put($, clock, 'fix the login redirect')
  // A short small edit is easy: Haiku fits, and on a 30k context the switch is cheap enough to save.
  expect((await band.find({ type: 'Text', text: 'easy' }))?.text).toBe('easy')
  expect((await band.find({ type: 'Text', text: /^→ haiku/ }))?.text).toBe('→ haiku −$0.01–0.05')
  expect((await band.find({ type: 'Text', text: /~\$0\.02–0\.06/ }))?.text).toBe('66–221k ~$0.02–0.06')

  await $.ui.press({ plugin: 'jak-turnmeter', key: 'view' })
  expect((await band.find({ type: 'Text', text: /^post/ }))?.text).toMatch(/^post\s+-/)
  // 2-6 steps over a 30k context, priced at Sonnet's rates
  expect((await band.find({ type: 'Text', text: /^pre/ }))?.text).toMatch(/^pre\s+66k–221k\s+~\$0\.02–0\.06\s+16s–2m\s+2–6/)

  // Sent, the prompt leaves the box: the band has no next turn, and the turn keeps the estimate it was sent with.
  await $.prompt.submit({ text: 'fix the login redirect', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'fix the login redirect', turnId: 't1' })
  expect((await band.find({ type: 'Text', text: /^pre/ }))?.text).toMatch(NONE)
  for (const index of [0, 1]) for await (const _ of $.turn.step({ turnId: 't1', index, model: 'claude-sonnet-5-5', effort: 'high', messageCount: 1 })) void _
  usd = 0.35
  await $.turn.complete({ answer: 'done', durationMs: 42000, isAborted: false, turnId: 't1', reason: 'answer', usage: USAGE })

  expect((await band.find({ type: 'Text', text: /^post/ }))?.text).toMatch(/^post\s+85k\s+~\$0\.25\s+42s\s+2/)
  expect((await band.find({ type: 'Text', text: ' ✓' }))?.text).toBe(' ✓')
  expect((await band.find({ type: 'Text', text: /read 70k/ }))?.text).toMatch(/read 70k · write 12k · out 3k/)
  expect((await band.find({ type: 'Text', text: /high effort/ }))?.text).toBe('· high effort')

  // The models are priced for a draft.
  await put($, clock, 'fix the login redirect')
  await $.ui.press({ plugin: 'jak-turnmeter', key: 'models' })
  expect((await band.find({ type: 'Text', text: /^● sonnet/ }))?.text).toMatch(/^● sonnet/)
  expect((await band.find({ type: 'Text', text: 'fits' }))?.text).toBe('fits')
  await band.unmount()

  // The sample the next estimates learn from: counted steps, the known context, no prompt text.
  expect(stored.history2).toEqual([
    { kind: 'small edit', level: 'easy', steps: 2, ctx: 30000, prompt: 6, tokens: 85000, seconds: 42, mix: expect.any(Object), isHour: false, usd: expect.any(Number), at: expect.any(Number) },
  ])
  expect(stored.startCtx).toBeUndefined()

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await pane.find({ type: 'Text', text: /turns? ·/ }))?.text).toBe('1 turn · 85k · ~$0.25 · 42s · 100% in range')
  expect((await pane.find({ type: 'Text', text: /fix the login/ }))?.text).toMatch(/^1\s+fix the login redirect\s+66k–221k\s+85k/)
  await pane.unmount()
})

test('a prompt typed over a running turn does not take that turn’s place', async ($, on) => {
  let usd = 0.1
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'turnmeter' } }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('clock.now', () => ({ value: 1 }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 30000, window: 200000 }, rateLimits: [], cost: { usd } } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done', reason: 'answer' }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'rename the\nhelper', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'rename the\nhelper', turnId: 't1' })
  usd = 0.9
  await $.prompt.submit({ text: 'what time is it', wait: false, origin: { kind: 'composer' }, turnId: 't1' })
  usd = 1.1
  await $.turn.complete({ answer: 'done', durationMs: 42000, isAborted: false, turnId: 't1', reason: 'answer', usage: USAGE })
  await $.turn.start({ text: 'what time is it', turnId: 't2' })
  usd = 1.2
  await $.turn.complete({ answer: 'done', durationMs: 2000, isAborted: false, turnId: 't2', reason: 'answer', usage: USAGE })

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // The first row keeps its own prompt (on one line) and the whole turn's cost; the second has its own.
  expect((await pane.find({ type: 'Text', text: /rename the helper/ }))?.text).toMatch(/^1\s+rename the helper\s.*~\$1\.00\s+42s/)
  expect((await pane.find({ type: 'Text', text: /what time is it/ }))?.text).toMatch(/^2\s+what time is it\s.*~\$0\.10\s+2s/)
  await pane.unmount()
})

test('the AI estimate takes over from the word rules, and switching it off drops what Haiku still owes', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  let draft = 'add a comment to the parser'
  let calls = 0
  on('command.register', () => ({ value: { command: 'turnmeter' } }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 30000, window: 200000 }, rateLimits: [], cost: { usd: 0 } } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.change', (_, e) => ({ text: e.text }))
  // Haiku answers two seconds after it is asked.
  on('model.complete', async () => {
    calls++
    await clock.sleep(2000)
    const text = JSON.stringify({ kind: 'multi-file', steps: 20, level: 'difficult' })
    return { value: { isAnswered: true as const, text, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  // The kit raises prompt.change, though its typings leave it off a test's $.
  const box = $.prompt as unknown as { change: (e: { text: string; cursor: number; origin: { kind: 'history' } }) => Promise<unknown> }
  const type = async (text: string) => {
    draft = text
    await box.change({ text, cursor: text.length, origin: { kind: 'history' } })
    await clock.advance(250)
  }
  const line = async (re: RegExp) => (await band.find({ type: 'Text', text: re }))?.text

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await $.ui.press({ plugin: 'jak-turnmeter', key: 'view' })
  await type(draft)
  // Off: the word rules call it a small, easy edit.
  expect(await line(/^pre/)).toMatch(/\b2–6\s*$/)
  expect(await line(/^AI/)).toBeUndefined()

  // On: Haiku is asked about the draft at once, and the band says so while it thinks.
  const pressing = $.ui.press({ plugin: 'jak-turnmeter', key: 'ai' })
  await clock.settle()
  expect(calls).toBe(1)
  expect(await line(/^AI/)).toMatch(/^AI\s+thinking…/)
  await clock.advance(2000)
  await pressing
  // Its answer replaces the rules: 20 steps become a 12–30 range, and difficult points to Opus.
  expect(await line(/^AI/)).toMatch(/^AI\s+multi-file · ~20 steps · difficult/)
  expect(await line(/^pre/)).toMatch(/\b12–30\s*$/)
  expect(await line(/^difficult$/)).toBe('difficult')
  expect(await line(/^→ opus/)).toMatch(/^→ opus \+\$/)

  // A new draft asks again after a second's pause; switched off while Haiku thinks, its answer is dropped.
  await type('add a comment to the parser and the lexer')
  // The last answer was about another draft: the rules hold until Haiku answers this one.
  expect(await line(/^AI/)).toMatch(/^AI\s+thinking…/)
  expect(await line(/^pre/)).toMatch(/\b2–6\s*$/)
  await clock.advance(1000)
  expect(calls).toBe(2)
  await $.ui.press({ plugin: 'jak-turnmeter', key: 'ai' })
  await clock.advance(2000)
  expect(await line(/^AI/)).toBeUndefined()
  expect(await line(/^pre/)).toMatch(/\b2–6\s*$/)
  expect(await line(/^easy$/)).toBe('easy')

  // Switched off during the pause, the waiting ask never goes out.
  const pressing2 = $.ui.press({ plugin: 'jak-turnmeter', key: 'ai' })
  await clock.advance(2000)
  await pressing2
  expect(calls).toBe(3)
  await type('add a comment to the lexer')
  await $.ui.press({ plugin: 'jak-turnmeter', key: 'ai' })
  await clock.advance(5000)
  expect(calls).toBe(3)
  await band.unmount()
})

test('the desktop draws the details as one image, with words on its buttons', async ($, on) => {
  const clock = mock.clock(on)
  let usd = 0.1
  mock.store(on)
  on('command.register', () => ({ value: { command: 'turnmeter' } }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 30000, window: 200000 }, rateLimits: [], cost: { usd } } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.change', (_, e) => ({ text: e.text }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done', reason: 'answer' }))
  const image = async (re: RegExp) => (await band.findAll({ type: 'Svg' })).find(x => re.test(String(x.props.alt)))?.props as { alt: string; source: string } | undefined

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await put($, clock, 'fix the login redirect')
  // Compact: the two pills are one image, the figures plain text beside it.
  expect((await image(/task/))?.alt).toBe('easy task, → haiku −$0.01–0.05')
  expect((await band.find({ type: 'Text', text: /^~\$/ }))?.text).toBe('~$0.02–0.06')
  expect((await band.find({ type: 'Button', key: 'ai' }))?.props.label).toBe('AI estimate, off')
  expect((await band.find({ type: 'Button', key: 'view' }))?.props.label).toBe('Details')

  // Sent, the prompt leaves the box: the row asks for a draft again.
  await $.prompt.submit({ text: 'fix the login redirect', wait: false, origin: { kind: 'composer' } })
  await $.turn.start({ text: 'fix the login redirect', turnId: 't1' })
  expect((await band.find({ type: 'Text', text: 'type a draft' }))?.text).toBe('type a draft')
  usd = 0.35
  await $.turn.complete({ answer: 'done', durationMs: 42000, isAborted: false, turnId: 't1', reason: 'answer', usage: USAGE })
  expect((await band.find({ type: 'Text', text: '✓' }))?.props.color).toBe('success')

  await $.ui.press({ plugin: 'jak-turnmeter', key: 'view' })
  expect((await image(/^Next turn/))?.alt).toMatch(/^Next turn, type a draft to see an estimate: cost -, tokens -, time -, steps -\. Last turn: cost ~\$0\.25/)
  await put($, clock, 'fix the login redirect')
  const panel = await image(/^Next turn/)
  expect(panel?.alt).toBe(
    'Next turn, from word rules: cost ~$0.02–0.06, tokens 66k–221k, time 16s–2m, steps 2–6. → haiku saves $0.01–0.05, switch costs +<$0.01. ' +
      'Last turn: cost ~$0.25, tokens 85k, time 42s, steps 1, ✓ in range.',
  )
  // The image carries the same words, the verdict and what the turn was estimated at.
  for (const words of ['NEXT TURN', 'LAST TURN', '>→ haiku saves $0.01–0.05<', '>✓ in range<', '>estimate was 66–221k<', '>read 70k · write 12k · out 3k<'])
    expect(panel?.source).toContain(words)
  expect(panel?.source).not.toContain('fable 5.2')

  await $.ui.press({ plugin: 'jak-turnmeter', key: 'models' })
  const withModels = await image(/^Next turn/)
  expect(withModels?.alt).toMatch(/Models: haiku 5\.5 <\$0\.01, fits, switch \+<\$0\.01; sonnet 5\.5 ~\$0\.02–0\.06, current model; opus 5\.5 /)
  expect(withModels?.source).toContain('>fable 5.2<')
  expect((await band.find({ type: 'Button', key: 'view' }))?.props.label).toBe('Compact')
  await band.unmount()
})

test('the Next turn card glows for a moment when its figures change, and only then', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  let draft = 'add a comment to the parser'
  on('command.register', () => ({ value: { command: 'turnmeter' } }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 30000, window: 200000 }, rateLimits: [], cost: { usd: 0 } } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.change', (_, e) => ({ text: e.text }))
  // The kit raises prompt.change, though its typings leave it off a test's $.
  const box = $.prompt as unknown as { change: (e: { text: string; cursor: number; origin: { kind: 'history' } }) => Promise<unknown> }
  const type = async (text: string) => {
    draft = text
    await box.change({ text, cursor: text.length, origin: { kind: 'history' } })
    await clock.advance(250)
  }
  const panel = async () => String((await band.findAll({ type: 'Svg' })).find(x => /^Next turn/.test(String(x.props.alt)))?.props.source)
  const steps = async () => /steps ([^.]+)\./.exec(String((await band.findAll({ type: 'Svg' })).find(x => /^Next turn/.test(String(x.props.alt)))?.props.alt))?.[1]

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await $.ui.press({ plugin: 'jak-turnmeter', key: 'view' })
  // Nothing typed: no figures, so nothing to glow.
  expect(await panel()).toContain('NEXT TURN')
  expect(await panel()).not.toContain('class="glow"')

  // The first figures glow, for a second and a half.
  await type(draft)
  expect(await steps()).toBe('2–6')
  expect(await panel()).toContain('class="glow"')
  expect(await panel()).toContain('@keyframes glow')
  await clock.advance(1500)
  expect(await panel()).not.toContain('class="glow"')

  // Drawn again with the same figures, the card stays as it is.
  await $.ui.press({ plugin: 'jak-turnmeter', key: 'models' })
  expect(await panel()).toContain('>fable 5.2<')
  expect(await panel()).not.toContain('class="glow"')

  // Other figures glow again.
  await type('refactor the auth module across all files')
  expect(await steps()).not.toBe('2–6')
  expect(await panel()).toContain('class="glow"')
  await clock.advance(1500)
  expect(await panel()).not.toContain('class="glow"')
  await band.unmount()
})

test('the band follows a model switch, and its Use button asks for the model that fits', async ($, on) => {
  const clock = mock.clock(on)
  let model = 'claude-sonnet-5-5'
  const ran: string[] = []
  mock.store(on)
  on('command.register', () => ({ value: { command: 'turnmeter' } }))
  on('session.model', () => ({ value: model }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 30000, window: 200000 }, rateLimits: [], cost: { usd: 0 } } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.change', (_, e) => ({ text: e.text }))
  on('command.run', (_, e) => {
    ran.push(`/${e.command} ${e.args}`)
    return { text: '' }
  })
  on('classic.PostModelSwitch', () => ({}))
  // The desktop app's own tool for a session's model; null is a session with no app (the terminal).
  let app: { isError: boolean; text: string } | null = null
  const asked: unknown[] = []
  const toasts: string[] = []
  on('mcp.call', (_, e) => {
    if (!app) return { deny: `no connected MCP tool "${e.tool}" on a server named "${e.server}"` }
    asked.push([e.server, e.tool, e.args])
    return { value: { content: [{ type: 'text', text: app.text }], isError: app.isError } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const switchTo = async (to: string) => {
    const from = model
    model = to
    await $.classic.PostModelSwitch({ from_model: from, to_model: to, requested_model: to, source: 'command', context_tokens: 30000, prompt_cache_warm: true, cache_ttl: '5m', estimated_cache_write_usd: 0, pricing: 'catalog' })
  }

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    ran.length = 0
    const band = await $.ui.mount({ ...BAND, surface })
    await put($, clock, 'fix the login redirect')
    // An easy task on Sonnet: Haiku fits, and one press asks the engine for it.
    expect((await band.find({ type: 'Text', text: 'sonnet 5.5' }))?.text).toBe('sonnet 5.5')
    expect((await band.find({ type: 'Button', key: 'use' }))?.props.label).toBe('Use haiku')
    await $.ui.press({ plugin: 'jak-turnmeter', key: 'use' })
    expect(ran).toEqual(['/model haiku'])
    // In the desktop app the app is asked instead, by the id its picker lists, and /model is not run.
    app = { isError: false, text: 'Asked this session for it.' }
    await $.ui.press({ plugin: 'jak-turnmeter', key: 'use' })
    expect(asked).toEqual([['ccd_session_mgmt', 'set_session_model', { session_id: 'self', model: 'claude-haiku-5-5' }]])
    // The app's refusal is shown in its own words, and /model is not tried behind it.
    app = { isError: true, text: 'This tool does not act on this session.' }
    await $.ui.press({ plugin: 'jak-turnmeter', key: 'use' })
    expect([ran, toasts]).toEqual([['/model haiku'], ['This tool does not act on this session.']])
    app = null
    asked.length = toasts.length = 0

    // The switch itself, from the band or from /model, draws the band again on the new model.
    await switchTo('claude-haiku-5-5')
    expect((await band.find({ type: 'Text', text: 'haiku 5.5' }))?.text).toBe('haiku 5.5')
    expect(await band.find({ type: 'Button', key: 'use' })).toBeFalsy()
    await switchTo('claude-sonnet-5-5')
    expect((await band.find({ type: 'Text', text: 'sonnet 5.5' }))?.text).toBe('sonnet 5.5')
    await band.unmount()
  }
})

test('an emptied prompt box has no next turn, and the band shows what it waits on', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  let draft = ''
  let calls = 0
  on('command.register', () => ({ value: { command: 'turnmeter' } }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 30000, window: 200000 }, rateLimits: [], cost: { usd: 0 } } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.change', (_, e) => ({ text: e.text }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'done', reason: 'answer' }))
  // Haiku answers two seconds after it is asked.
  on('model.complete', async () => {
    calls++
    await clock.sleep(2000)
    const text = JSON.stringify({ kind: 'multi-file', steps: 20, level: 'difficult' })
    return { value: { isAnswered: true as const, text, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }
  })
  const type = async (text: string) => {
    draft = text
    await put($, clock, text)
  }
  const line = async (re: RegExp) => (await band.find({ type: 'Text', text: re }))?.text
  const waits = async () => (await band.find({ type: 'Progress' }))?.props.label

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await $.ui.press({ plugin: 'jak-turnmeter', key: 'view' })
  await type('fix the login redirect')
  expect(await line(/^pre/)).toMatch(/\b2–6\s*$/)
  expect(await waits()).toBeUndefined()

  // Emptied, the box has no next turn; a slash command is none either.
  await type('')
  expect(await line(/^pre/)).toMatch(NONE)
  expect(await line(/^easy$/)).toBeUndefined()
  await type('fix the login redirect')
  expect(await line(/^pre/)).toMatch(/\b2–6\s*$/)
  await type('/model haiku')
  expect(await line(/^pre/)).toMatch(NONE)

  // Emptied inside the typing pause, the draft's estimate never shows.
  await ($.prompt as unknown as Box).change({ text: 'fix the login redirect', cursor: 22, origin: { kind: 'history' } })
  await type('')
  expect(await line(/^pre/)).toMatch(NONE)

  // A prompt another plugin sends leaves the person's draft, and its estimate, where they are.
  await type('fix the login redirect')
  await $.prompt.submit({ text: 'run the nightly check', wait: false, origin: { kind: 'plugin', name: 'other' } })
  expect(await line(/^pre/)).toMatch(/\b2–6\s*$/)

  // With the AI estimate on, the band shows it is waiting while Haiku thinks, and not after.
  const pressing = $.ui.press({ plugin: 'jak-turnmeter', key: 'ai' })
  await clock.settle()
  expect(await waits()).toBe('estimating')
  await clock.advance(2000)
  await pressing
  expect(await waits()).toBeUndefined()
  expect(await line(/^pre/)).toMatch(/\b12–30\s*$/)

  // Emptied while Haiku thinks: the wait ends with the draft, and the late answer brings nothing back.
  await type('fix the logout redirect')
  await clock.advance(1000)
  expect([calls, await waits()]).toEqual([2, 'estimating'])
  await type('')
  expect(await waits()).toBeUndefined()
  await clock.advance(2000)
  expect(await line(/^pre/)).toMatch(NONE)
  expect(await line(/^AI/)).toMatch(/^AI\s+waiting for a draft/)

  // Emptied before Haiku is asked, the ask never goes out.
  await type('fix the signup redirect')
  await type('')
  await clock.advance(5000)
  expect(calls).toBe(2)

  // Sent, the prompt leaves the box, and the turn is judged by the estimate Haiku's answer gave it.
  await type('fix the login redirect')
  await clock.advance(3000)
  expect([calls, await line(/^pre/)]).toEqual([3, expect.stringMatching(/\b12–30\s*$/)])
  await $.prompt.submit({ text: draft, wait: false, origin: { kind: 'composer' } })
  expect(await line(/^pre/)).toMatch(NONE)
  await type('')
  await $.turn.start({ text: 'fix the login redirect', turnId: 't1' })
  await $.turn.complete({ answer: 'done', durationMs: 42000, isAborted: false, turnId: 't1', reason: 'answer', usage: USAGE })
  await band.unmount()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await pane.find({ type: 'Text', text: /fix the login/ }))?.text).toMatch(/^1\s+fix the login redirect\s+514k–1\.8M\s+85k/)
  await pane.unmount()

  // While a turn runs the band says so: the terminal with its spinner, the desktop with a turning arc and the words.
  const props = { ...BAND.props, isWorking: true }
  const term = await $.ui.mount({ ...BAND, props, surface: 'terminal' })
  expect((await term.find({ type: 'Progress' }))?.props.label).toBe('turn running')
  await term.unmount()
  const desk = await $.ui.mount({ ...BAND, props, surface: 'desktop' })
  expect((await desk.find({ type: 'Text', text: 'turn running' }))?.text).toBe('turn running')
  expect(String((await desk.findAll({ type: 'Svg' })).find(x => x.props.alt === 'loading')?.props.source)).toContain('@keyframes spin')
  await desk.unmount()
})

test('the hide button folds the band to the logo and its show button', async ($, on) => {
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: /^pre/ })).toBeTruthy()
  await $.ui.press({ plugin: 'jak-turnmeter', key: 'hide' })
  expect(await band.find({ type: 'Text', text: /^pre/ })).toBeFalsy()
  expect(await band.find({ type: 'Button', key: 'show' })).toBeTruthy()
  await band.unmount()
})

test('steps are learned from the same kind of turn, and other kinds never shrink them', () => {
  const big = 'refactor the auth module to use the new session store'
  const steps = (past: Past[]) => {
    const e = estimate(big, 60000, past, null)
    return [e.stepsLo, e.stepsHi]
  }
  expect(steps([])).toEqual([8, 25])
  expect(steps([turn('question', 1), turn('question', 1), turn('question', 1)])).toEqual([8, 25])
  expect(steps([turn('question', 40), turn('question', 40), turn('question', 40)])).toEqual([8, 48])
  expect(steps([turn('multi-file', 40), turn('multi-file', 40)])).toEqual([32, 48])
  // A turn whose starting context was a guess (ctx 0) does not bend the token model.
  const clean = estimate(big, 60000, [], null).lo
  expect(estimate(big, 60000, [turn('question', 1, { ctx: 0 }), turn('question', 1, { ctx: 0 })], null).lo).toBe(clean)
})

test('kind, difficulty and the model named come from the words, read in order', () => {
  const kinds = (text: string) => [classify(text), levelOf(text, classify(text))]
  expect(kinds('what is the performance of the build across platforms?')).toEqual(['question', 'easy'])
  expect(kinds('add a comment to line 5')).toEqual(['small edit', 'easy'])
  expect(kinds('add a dark mode toggle to the settings page')).toEqual(['multi-file', 'medium'])
  expect(kinds('refactor the auth module across all files')).toEqual(['multi-file', 'difficult'])

  expect([familyOf('claude-opus-5-5[1m]'), modelName('claude-opus-5-5[1m]')]).toEqual(['opus', 'opus 5.5'])
  expect([familyOf('sonnet'), modelName('sonnet')]).toEqual(['sonnet', 'sonnet'])
  expect([familyOf('claude-mythos-5-2'), modelName('claude-mythos-5-2')]).toEqual(['fable', 'mythos 5.2'])
  // A version the table does not price gets no price, and a date is not read as a version.
  expect([familyOf('claude-fable-5-1'), modelName('claude-fable-5-1')]).toEqual([undefined, 'fable 5.1'])
  expect([familyOf('claude-sonnet-4-20250514'), modelName('claude-sonnet-4-20250514')]).toEqual([undefined, 'sonnet 4'])
  expect([familyOf('claude-3-5-sonnet-20241022'), modelName('claude-3-5-sonnet-20241022')]).toEqual([undefined, '3-5-sonnet-20241022'])
})

test('the suggestion counts the switch, and a 1-hour cache makes a switch cost more', () => {
  const ask = 'what does this function return'
  expect(suggest(estimate(ask, 20000, [], null), 'sonnet').text).toBe('→ haiku −$0.003–0.02')
  expect(suggest(estimate(ask, 20000, [], null), 'haiku').text).toBe('✓ fits')
  expect(suggest(estimate(ask, 300000, [], null), 'sonnet').text).toBe('stay · switch costs more')
  expect(suggest(estimate('refactor the auth module', 60000, [], null), 'haiku').text).toMatch(/^→ opus \+\$\d+\.\d\d–\d+\.\d\d$/)
  expect(suggest(estimate('refactor the auth module', 60000, [], null), 'fable').text).toBe('✓ fits')

  const short = estimate(ask, 300000, [turn('question', 1)], null)
  const hour = estimate(ask, 300000, [turn('question', 1, { isHour: true })], null)
  expect([short.writeX, hour.writeX]).toEqual([1.25, 2])
  expect([switchCost(short, 'fable').toFixed(2), switchCost(hour, 'fable').toFixed(2)]).toEqual(['2.94', '4.74'])
})
