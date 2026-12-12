import { atom, read, update } from 'claude-code'
import type { ElementConstructor, EngineInterface, Register, SvgProps } from 'claude-code'

import type { Actual, Estimate, Family, Hint, Kind, Level, Mix, Past, TurnRow } from '../types'
import { panelSvg, pillsSvg, spinnerSvg, switchSvg } from './svg'
import type { Cards, Chip, Tile, Tone } from './svg'

const PANE = 'jak-turnmeter-turns'

// Change a shape tag when that value's fields change: it declines what an earlier version stored.
const pre = atom({ plugin: 'jak-turnmeter', key: 'pre' } as const, null, { shape: 'est-3' })
const last = atom({ plugin: 'jak-turnmeter', key: 'last' } as const, null, { shape: 'act-2' })
const turns = atom({ plugin: 'jak-turnmeter', key: 'turns' } as const, [], { shape: 'turns-4' })
const hint = atom({ plugin: 'jak-turnmeter', key: 'hint' } as const, null, { shape: 'hint-2' })
const haikuOn = atom({ plugin: 'jak-turnmeter', key: 'isHaikuOn' } as const, false)
const hidden = atom({ plugin: 'jak-turnmeter', key: 'isHidden' } as const, false)
const compact = atom({ plugin: 'jak-turnmeter', key: 'isCompact' } as const, true)
const overOnly = atom({ plugin: 'jak-turnmeter', key: 'isOverOnly' } as const, false)
const modelsOpen = atom({ plugin: 'jak-turnmeter', key: 'isModelsOpen' } as const, false)
const effort = atom({ plugin: 'jak-turnmeter', key: 'effort' } as const, null)
const switched = atom({ plugin: 'jak-turnmeter', key: 'model' } as const, null)

const KINDS: readonly { kind: Kind; re: RegExp; steps: [number, number] }[] = [
  { kind: 'multi-file', re: /\b(build|implement|create|refactor|migrate|feature|add|port)\b/i, steps: [8, 25] },
  { kind: 'investigation', re: /\b(debug|investigate|trace|why|diagnose|root cause|find out)\b/i, steps: [5, 15] },
  { kind: 'small edit', re: /\b(fix|change|rename|update|tweak|remove|bump|delete)\b/i, steps: [2, 6] },
  { kind: 'question', re: /\b(what|how|explain|show|list|where|which)\b/i, steps: [1, 3] },
]
const KIND_NAMES = KINDS.map(k => k.kind)
const LEVELS: Level[] = ['easy', 'medium', 'difficult']
const FAMILIES: Family[] = ['haiku', 'sonnet', 'opus', 'fable']
const RANK: Record<Family, number> = { haiku: 0, sonnet: 1, opus: 2, fable: 3 }
const FIT: Record<Level, Family> = { easy: 'haiku', medium: 'sonnet', difficult: 'opus' }
const BEST: Record<Family, string> = { haiku: 'easy', sonnet: 'medium', opus: 'difficult', fable: 'long tasks' }
const LEVEL_COLOR: Record<string, Tone> = { easy: 'success', medium: 'warning', difficult: 'error' }

// $ per million tokens: input, output, cache read. A cache write costs the input price times the
// estimate's writeX. Haiku's cache read is 0.1x its input: a real session's bill matched it.
const PRICES: Record<Family, { in: number; out: number; read: number }> = {
  haiku: { in: 0.1, out: 0.5, read: 0.01 },
  sonnet: { in: 2, out: 10, read: 0.1 },
  opus: { in: 4, out: 20, read: 0.2 },
  fable: { in: 8, out: 40, read: 0.2 },
}
// The version each row prices: another version of the family gets no cost, not a wrong one.
const VERSION: Record<Family, string> = { haiku: '5.5', sonnet: '5.5', opus: '5.5', fable: '5.2' }
// Haiku 5.5 charges 5x once a prompt passes 100k tokens.
const HAIKU_LONG = { in: 0.5, out: 2.5, read: 0.05 }
const priceOf = (f: Family, ctx: number) => (f === 'haiku' && ctx > 100_000 ? HAIKU_LONG : PRICES[f])

// A long session's turn is mostly cache reads; learned from real turns once there are some.
const MIX: Mix = { input: 0.003, write: 0.04, read: 0.95, output: 0.007 }

// The round AT mark; the media query follows the app's light or dark look.
const LOGO =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20">' +
  '<style>.b{fill:#534AB7}.t{fill:#EEEDFE}@media (prefers-color-scheme:dark){.b{fill:#AFA9EC}.t{fill:#26215C}}</style>' +
  '<circle class="b" cx="10" cy="10" r="10"/>' +
  '<text class="t" x="10" y="13.4" text-anchor="middle" font-family="-apple-system,Helvetica,Arial,sans-serif" font-size="9" font-weight="600">AT</text></svg>'

const median = (xs: number[]) => {
  if (xs.length === 0) return undefined
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2
}
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] ?? 0
}

// A prompt that opens with a question word asks, whatever verbs follow; one that names a single
// spot is a small edit even when it says "add".
const ASKS = /^(what|where|which|who|when|explain|list|show|how)\b/i
const TINY = /\b(comment|typo|docstring|line \d+|this line)\b/i
export const classify = (text: string): Kind =>
  ASKS.test(text) ? 'question' : TINY.test(text) ? 'small edit' : (KINDS.find(k => k.re.test(text))?.kind ?? 'small edit')

const HARD = /\b(refactor|migrat\w*|architecture|redesign|rewrite|concurrency|race condition|all files|every file|whole (repo|codebase)|end[- ]to[- ]end)\b/i
export const levelOf = (text: string, kind: Kind): Level => {
  const words = text.split(/\s+/).filter(Boolean).length
  if (words > 120 || (kind !== 'question' && HARD.test(text))) return 'difficult'
  if (kind === 'question' || (kind === 'small edit' && words <= 25)) return 'easy'
  return 'medium'
}

/** Whole-turn tokens for s steps: each re-reads the context, which grows by ~2k a step. */
const raw = (s: number, ctx: number, prompt: number) => s * (ctx + prompt) + s * s * 1000 + s * 800
/** The starting context a finished turn implies: raw() solved for ctx. */
const ctxOf = (tokens: number, s: number, prompt: number) => Math.max(1000, Math.round(tokens / s - s * 1000 - 800 - prompt))

const mixOf = (past: Past[]): Mix => {
  const recent = past.slice(-20)
  if (recent.length < 2) return MIX
  const m = {
    input: median(recent.map(p => p.mix.input)) ?? MIX.input,
    write: median(recent.map(p => p.mix.write)) ?? MIX.write,
    read: median(recent.map(p => p.mix.read)) ?? MIX.read,
    output: median(recent.map(p => p.mix.output)) ?? MIX.output,
  }
  const sum = m.input + m.write + m.read + m.output || 1
  return { input: m.input / sum, write: m.write / sum, read: m.read / sum, output: m.output / sum }
}

/** Steps come from how many this kind of turn really took; tokens from steps and the context. */
export const estimate = (text: string, ctx: number, past: Past[], hn: Hint | null): Estimate => {
  const kind = hn?.kind ?? classify(text)
  const level = hn?.level ?? levelOf(text, kind)
  const prompt = Math.ceil(text.length / 4)
  const mine = past.filter(p => p.kind === kind).slice(-20).map(p => p.steps)
  const any = past.slice(-20).map(p => p.steps)
  const base = KINDS.find(k => k.kind === kind)?.steps ?? [2, 6]
  const learned = (xs: number[]): [number, number] => [Math.max(1, Math.floor(quantile(xs, 0.25) * 0.8)), Math.max(1, Math.ceil(quantile(xs, 0.75) * 1.2))]
  // Turns of other kinds may only raise this kind's default: three quick questions say nothing
  // about how long a refactor runs.
  const [stepsLo, stepsHi]: [number, number] = hn
    ? [Math.max(1, Math.round(hn.steps * 0.6)), Math.max(1, Math.ceil(hn.steps * 1.5))]
    : mine.length >= 2
      ? learned(mine)
      : any.length >= 3
        ? [base[0], Math.max(base[1], learned(any)[1])]
        : base
  // Per-step drift between the model and real turns (tool output size, thinking), from recent turns
  // whose starting context was known.
  const ratios = past.slice(-20).filter(p => p.ctx > 0).map(p => p.tokens / raw(p.steps, p.ctx, p.prompt))
  const f = ratios.length >= 2 ? Math.min(3, Math.max(0.3, median(ratios) ?? 1)) : 1
  const timed = past.slice(-30).map(p => p.seconds / p.steps)
  const sps = timed.length >= 3 ? median(timed) : undefined
  return {
    kind,
    level,
    prompt,
    stepsLo,
    stepsHi: Math.max(stepsLo, stepsHi),
    lo: raw(stepsLo, ctx, prompt) * f,
    hi: raw(Math.max(stepsLo, stepsHi), ctx, prompt) * f,
    secLo: stepsLo * (sps ?? 8),
    secHi: Math.max(stepsLo, stepsHi) * (sps ?? 15),
    ctx,
    mix: mixOf(past),
    writeX: past[past.length - 1]?.isHour ? 2 : 1.25,
  }
}

const costAt = (tokens: number, e: Estimate, f: Family) => {
  const p = priceOf(f, e.ctx)
  const m = e.mix
  return (tokens * (m.input * p.in + m.write * p.in * e.writeX + m.read * p.read + m.output * p.out)) / 1e6
}
export const costRange = (e: Estimate, f: Family): [number, number] => [costAt(e.lo, e, f), costAt(e.hi, e, f)]
/** A new model has nothing cached: its first step writes the whole context instead of reading it. */
export const switchCost = (e: Estimate, f: Family) => (e.ctx * (priceOf(f, e.ctx).in * e.writeX - priceOf(f, e.ctx).read)) / 1e6

// One or two digits a part, so a date suffix (claude-sonnet-4-20250514) is not read as a version.
const NAME = /(haiku|sonnet|opus|fable|mythos)(?:[-\s]?(\d{1,2})(?!\d)(?:[-.](\d{1,2})(?!\d))?)?/i
const parse = (model: string) => {
  const id = model.replace(/\[[^\]]*\]/g, '')
  const m = NAME.exec(id)
  if (!m) return null
  const name = (m[1] ?? '').toLowerCase()
  // No version after the name but digits elsewhere (claude-3-5-sonnet-...): a version this cannot read.
  const version = m[2] ? m[2] + (m[3] ? '.' + m[3] : '') : /\d/.test(id) ? '?' : ''
  return { name, family: (name === 'mythos' ? 'fable' : name) as Family, version }
}
/** The price row for a model: its family's, when the id names no version or the one the row prices. */
export const familyOf = (model: string): Family | undefined => {
  const p = parse(model)
  return p && (p.version === '' || p.version === VERSION[p.family]) ? p.family : undefined
}
export const modelName = (model: string) => {
  const p = parse(model)
  return p && p.version !== '?' ? `${p.name} ${p.version}`.trim() : model.replace(/^claude-/, '')
}

/** text: the short form a row holds; long and note: the same advice and its reason, for a card. */
export type Suggestion = { text: string; long: string; note: string; tone: Tone; fit: Family | null }
/** Which model fits the task, and what moving to it costs or saves this turn, switch included. */
export const suggest = (e: Estimate, cur: Family): Suggestion => {
  const fit = e.level === 'difficult' && RANK[cur] >= RANK.opus ? cur : FIT[e.level]
  if (fit === cur) return { text: '✓ fits', long: `✓ ${cur} fits`, note: `${e.level} task`, tone: 'success', fit }
  const [cLo, cHi] = costRange(e, cur)
  const [fLo, fHi] = costRange(e, fit)
  const sw = switchCost(e, fit)
  const dLo = fLo + sw - cLo
  const dHi = fHi + sw - cHi
  const gap = (a: number, b: number) => '$' + span(cents(Math.max(0, Math.min(a, b))), cents(Math.max(0, a, b)))
  const move = 'switch costs ' + switchText(sw)
  if (RANK[fit] > RANK[cur]) return { text: `→ ${fit} +${gap(dLo, dHi)}`, long: `→ ${fit} for this, +${gap(dLo, dHi)}`, note: `${cur} may need retries`, tone: 'warning', fit }
  if ((dLo + dHi) / 2 >= 0) return { text: 'stay · switch costs more', long: `stay on ${cur}`, note: `${fit} fits, but the ${move}`, tone: 'inactive', fit: null }
  return { text: `→ ${fit} −${gap(-dLo, -dHi)}`, long: `→ ${fit} saves ${gap(-dLo, -dHi)}`, note: move, tone: 'success', fit }
}

export const k = (n: number) => (n < 1000 ? String(Math.round(n)) : n < 1e6 ? Math.round(n / 1000) + 'k' : (n / 1e6).toFixed(1) + 'M')
// One unit for both ends where they share it: 2.4–4.8M, 35–100k.
const kspan = (lo: number, hi: number) =>
  lo >= 1e6 && hi >= 1e6 ? `${(lo / 1e6).toFixed(1)}–${(hi / 1e6).toFixed(1)}M` : lo >= 1000 && hi < 1e6 ? `${Math.round(lo / 1000)}–${Math.round(hi / 1000)}k` : span(k(lo), k(hi))
const tm = (s: number) => (s < 60 ? Math.round(s) + 's' : s < 3600 ? Math.round(s / 60) + 'm' : (s / 3600).toFixed(1) + 'h')
const span = (a: string, b: string) => (a === b ? a : a + '–' + b)
// Cost is a client-side estimate, so every cost figure carries a ~ (or reads as under a cent).
const approx = (n: number) => (n < 0.01 ? '<$0.01' : '~$' + n.toFixed(2))
// A sub-cent end keeps three decimals, so a range never reads "<$0.01–0.02".
const cents = (n: number) => (n < 0.0005 ? '0' : n < 0.01 ? n.toFixed(3) : n.toFixed(2))
const rangeCost = ([lo, hi]: [number, number]) => (hi < 0.01 ? '<$0.01' : '~$' + span(cents(lo), cents(hi)))
const switchText = (n: number) => (n < 0.01 ? '+<$0.01' : '+$' + n.toFixed(2))
const preLine = (e: Estimate | null, f: Family | undefined): [string, string, string, string] =>
  e ? [span(k(e.lo), k(e.hi)), f ? rangeCost(costRange(e, f)) : '-', span(tm(e.secLo), tm(e.secHi)), span(String(e.stepsLo), String(e.stepsHi))] : ['-', '-', '-', '-']
const postLine = (a: Actual | null): [string, string, string, string] =>
  a ? [k(a.tokens), a.usd === undefined ? '-' : approx(a.usd), tm(a.seconds), String(a.steps)] : ['-', '-', '-', '-']
const mark = (a: Actual) => (a.isAborted ? '×' : !a.isJudged ? '·' : a.isWithin ? '✓' : '▲')
const markColor = (a: Actual) => (a.isAborted || !a.isJudged ? 'inactive' : a.isWithin ? 'success' : 'warning')
const cols = (cells: string[], widths: number[]) => cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join('')
/** How a finished turn landed against the estimate it was sent with. */
const verdictOf = (a: Actual, e: Estimate | null): { text: string; short: string; tone: Tone } => {
  if (a.isAborted) return { text: 'stopped', short: 'stopped', tone: 'inactive' }
  if (!a.isJudged || !e) return { text: 'not estimated', short: '', tone: 'inactive' }
  if (a.isWithin) return { text: '✓ in range', short: '✓', tone: 'success' }
  const times = a.tokens / e.hi
  return { text: times < 1.05 ? 'just over' : `${times.toFixed(1)}× over`, short: 'over', tone: 'error' }
}
/** The estimate's range and the turn's landing point, each as a share of a track that holds both. */
const barOf = (tokens: number, e: Estimate) => {
  const max = Math.max(e.hi, tokens) * 1.1 || 1
  return { lo: e.lo / max, hi: e.hi / max, at: tokens / max }
}

const isMix = (x: unknown): x is Mix => {
  const m = x as Mix
  return !!m && [m.input, m.write, m.read, m.output].every(v => typeof v === 'number')
}
const isPast = (x: unknown): x is Past => {
  const p = x as Past
  return (
    !!p &&
    typeof p.steps === 'number' &&
    p.steps > 0 &&
    typeof p.ctx === 'number' &&
    typeof p.prompt === 'number' &&
    typeof p.tokens === 'number' &&
    typeof p.seconds === 'number' &&
    KIND_NAMES.includes(p.kind) &&
    LEVELS.includes(p.level) &&
    isMix(p.mix)
  )
}

const table = (list: TurnRow[]) => {
  if (list.length === 0) return 'No turns yet.'
  const head = '| # | prompt | est | actual | steps | cost | time | |\n|---|---|---|---|---|---|---|---|'
  const rows = list.map(r => {
    const [t, c, s, n] = postLine(r.act)
    return `| ${r.n} | ${r.snippet.replace(/\|/g, '/')} | ${r.est ? span(k(r.est.lo), k(r.est.hi)) : '-'} | ${t} | ${n} | ${c} | ${s} | ${mark(r.act)} |`
  })
  return [head, ...rows].join('\n')
}

// shortcut: these live in the module, so a hot reload mid-turn loses that turn's start; fine for a meter.
// The context the next turn starts on; unknown until the engine reports one.
let ctx: number | undefined
// What stands in until then: what the last session's first turn started on, else 20k.
let startCtx = 20000
let past: Past[] | undefined
let pending: { turnId: string; usd?: number; snippet: string; est: Estimate | null; steps: number; ctx?: number } | null = null
// The last prompt the person did not type: its turn is not theirs to estimate.
let meta: string | undefined
let asks = 0
let timer: { cancel: () => void } | undefined
let draftTimer: { cancel: () => void } | undefined
// Every change of the box takes a new number: work begun for an older draft is dropped when it lands.
let drafts = 0
// The Next turn figures the desktop last drew, and whether their card still glows from the last change.
const GLOW_MS = 1500
let shown: string | undefined
let isGlowing = false
let glowTimer: { cancel: () => void } | undefined

async function loadPast($: EngineInterface) {
  if (past) return past
  const stored = await $.store.get('history2')
  past = Array.isArray(stored) ? stored.filter(isPast) : []
  return past
}

async function estimateOf($: EngineInterface, text: string) {
  // Read again each time: a compaction moves it between turns.
  ctx = (await $.session.usage()).context.tokens || ctx
  const hn = await read($, hint)
  return estimate(text, ctx ?? startCtx, await loadPast($), hn && hn !== 'pending' ? hn : null)
}

/** mine: the draft the estimate is for; the box as it stands when not given. */
async function refresh($: EngineInterface, text: string, mine = drafts) {
  const est = await estimateOf($, text)
  if (mine === drafts) await update($, pre, () => est)
}

// An empty box has no next turn: its estimate goes, and so does a wait on Haiku. An answer Haiku
// already gave stays: a submit empties the box too, and the turn it starts is estimated with it.
async function clearDraft($: EngineInterface) {
  drafts++
  timer?.cancel()
  draftTimer?.cancel()
  await Promise.all([update($, pre, () => null), update($, hint, h => (h === 'pending' ? null : h))])
}

async function toggleHidden($: EngineInterface) {
  await update($, hidden, v => !v)
  await $.store.set('isHidden', await read($, hidden))
}

async function toggleCompact($: EngineInterface) {
  await update($, compact, v => !v)
  await $.store.set('isCompact', await read($, compact))
}

async function toggleModels($: EngineInterface) {
  await update($, modelsOpen, v => !v)
  await $.store.set('isModelsOpen', await read($, modelsOpen))
}

async function toggleHaiku($: EngineInterface) {
  await update($, haikuOn, v => !v)
  const text = (await $.prompt.read()).text.trim()
  const isDraft = text && !text.startsWith('/')
  if (!(await read($, haikuOn))) {
    // Off means no call: the one waiting on the typing pause goes too.
    timer?.cancel()
    await update($, hint, () => null)
    // The word rules take back the estimate Haiku's answer set.
    if (isDraft) await refresh($, text)
    return
  }
  if (isDraft) await askHaiku($, text)
}

// The desktop app owns its session's model and puts it back at the next message, so there the app
// is asked through its own tool. With no such tool (the terminal), /model as the person would type it.
async function useModel($: EngineInterface, f: Family) {
  const model = `claude-${f}-${VERSION[f].replace('.', '-')}`
  const app = await $.mcp.call('ccd_session_mgmt', 'set_session_model', { session_id: 'self', model }).catch(() => null)
  // The app's refusal is shown as it stands: /model is not tried behind it.
  if (app?.isError) return $.ui.toast(app.content.find(b => b.text)?.text ?? `Could not switch to ${f}`)
  if (!app) await $.command.run({ command: 'model', args: f }).catch(() => $.ui.toast(`Could not switch to ${f}`))
}

async function askHaiku($: EngineInterface, text: string) {
  const mine = ++asks
  await update($, hint, () => 'pending' as const)
  const r = await $.model.complete({
    model: 'haiku',
    maxTokens: 120,
    schema: {
      type: 'object',
      properties: { kind: { type: 'string', enum: KIND_NAMES }, steps: { type: 'integer' }, level: { type: 'string', enum: LEVELS } },
      required: ['kind', 'steps', 'level'],
      additionalProperties: false,
    },
    prompt:
      'A coding agent with file and shell tools will get the task below. Classify it, guess how many tool calls it needs, ' +
      'and rate how hard it is to get right. ' +
      `Reply only JSON: {"kind": one of ${JSON.stringify(KIND_NAMES)}, "steps": integer 1-60, "level": one of ${JSON.stringify(LEVELS)}}.\n\nTask:\n` +
      text.slice(0, 2000),
  })
  let found: Hint | null = null
  if (r.isAnswered) {
    try {
      const j = JSON.parse(r.text) as Hint
      if (KIND_NAMES.includes(j.kind) && LEVELS.includes(j.level) && Number.isFinite(j.steps))
        found = { kind: j.kind, level: j.level, steps: Math.min(60, Math.max(1, Math.round(j.steps))) }
    } catch {
      found = null
    }
  }
  // A newer ask owns the hint now.
  if (mine !== asks) return
  // Drop the answer when the switch went off or the draft moved on while Haiku thought.
  const isStale = !(await read($, haikuOn)) || (await $.prompt.read()).text.trim() !== text
  await update($, hint, () => (isStale ? null : found))
  if (!isStale) await refresh($, text)
}

async function onDraft($: EngineInterface, text: string, mine: number) {
  const isOn = await read($, haikuOn)
  if (mine !== drafts) return
  // An answer about the last draft says nothing about this one: the word rules hold until Haiku answers again.
  if (isOn) await update($, hint, () => 'pending' as const)
  await refresh($, text, mine)
  if (isOn && mine === drafts) timer = $.clock.after(1000, () => void askHaiku($, text))
}

// Typing never waits on the estimate: it runs 250ms after the last change.
function draftChanged($: EngineInterface, text: string) {
  // A slash command is not a task to estimate.
  if (!text || text.startsWith('/')) return void clearDraft($)
  const mine = ++drafts
  // Haiku is asked about the draft the person stopped on, not one they have typed past.
  timer?.cancel()
  draftTimer?.cancel()
  draftTimer = $.clock.after(250, () => void onDraft($, text, mine))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'turnmeter', description: "Show this session's turns: estimated vs actual tokens, cost and time" })
    ctx = (await $.session.usage()).context.tokens || undefined
    const start = await $.store.get('startCtx')
    if (typeof start === 'number' && start > 0) startCtx = start
    const isHid = await $.store.get('isHidden')
    const isCmp = await $.store.get('isCompact')
    const isMod = await $.store.get('isModelsOpen')
    if (typeof isHid === 'boolean') await update($, hidden, () => isHid)
    if (typeof isCmp === 'boolean') await update($, compact, () => isCmp)
    if (typeof isMod === 'boolean') await update($, modelsOpen, () => isMod)
    return next(e)
  })

  // Keys and pastes come as prompt.edit; recalls, clears and fills as prompt.change.
  on('prompt.edit', async ($, e, next) => {
    const box = await next(e)
    draftChanged($, box.text.trim())
    return box
  })

  on('prompt.change', async ($, e, next) => {
    draftChanged($, e.text.trim())
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    const text = e.text.trim()
    if (e.isMeta) meta = text
    // A prompt the person sends leaves the box; one a plugin sends leaves their draft where it is.
    else if (text && e.origin.kind !== 'plugin') await clearDraft($)
    return next(e)
  })

  // A turn's record starts when the turn does, not at submit: a prompt typed over a running turn
  // waits for its own, and must not take the running one's place.
  on('turn.start', async ($, e, next) => {
    const text = e.text.trim()
    if (!e.agentId && text && text !== meta) {
      // Estimate the exact text the turn runs on: the last draft may differ (a fill, a recalled entry).
      // The band is left alone: it shows the draft in the box, and the box is empty by now.
      const est = text.startsWith('/') ? null : await estimateOf($, text)
      const u = await $.session.usage()
      pending = { turnId: e.turnId, usd: u.cost?.usd, snippet: text.replace(/\s+/g, ' ').slice(0, 40), est, steps: 0, ctx }
    }
    if (!e.agentId) meta = undefined
    return next(e)
  })

  // Count the main loop's model requests, and note the effort they ask for.
  // turn.step streams, so its hook is a generator that passes the stream through untouched.
  on('turn.step', async function* ($, e, next) {
    if (!e.agentId) {
      if (pending?.turnId === e.turnId) pending.steps = Math.max(pending.steps, e.index + 1)
      const level = typeof e.effort === 'string' ? e.effort : null
      if (level !== (await read($, effort))) await update($, effort, () => level)
    }
    return yield* next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const out = await next(e)
    if (e.agentId || !pending || pending.turnId !== e.turnId) return out
    const p = pending
    pending = null
    const u = e.usage
    const tokens = u ? u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens : 0
    const usage = await $.session.usage()
    ctx = usage.context.tokens || ctx
    const act: Actual = {
      tokens,
      usd: p.usd !== undefined && usage.cost ? Math.max(0, usage.cost.usd - p.usd) : undefined,
      seconds: e.durationMs / 1000,
      steps: Math.max(1, p.steps),
      read: u?.cache_read_input_tokens ?? 0,
      write: (u?.cache_creation_input_tokens ?? 0) + (u?.input_tokens ?? 0),
      out: u?.output_tokens ?? 0,
      isJudged: !!p.est,
      isWithin: !p.est || tokens <= p.est.hi,
      isAborted: e.isAborted,
    }
    await update($, last, () => act)
    await update($, hint, () => null)
    await update($, turns, list => [...list, { n: list.length + 1, snippet: p.snippet, est: p.est, act }].slice(-500))
    if (u && !e.isAborted && p.est && tokens > 0) {
      const mix: Mix = {
        input: u.input_tokens / tokens,
        write: u.cache_creation_input_tokens / tokens,
        read: u.cache_read_input_tokens / tokens,
        output: u.output_tokens / tokens,
      }
      const sample: Past = {
        kind: p.est.kind,
        level: p.est.level,
        steps: act.steps,
        ctx: p.ctx ?? 0,
        prompt: p.est.prompt,
        tokens,
        seconds: act.seconds,
        mix,
        isHour: (u.ephemeral_1h_input_tokens ?? 0) > (u.ephemeral_5m_input_tokens ?? 0),
        usd: act.usd,
        at: await $.clock.now(),
      }
      // Read the list again first: another session may have added turns since this one loaded it.
      past = undefined
      past = [...(await loadPast($)), sample].slice(-200)
      await $.store.set('history2', past)
      // A session's first turn shows what a session starts on: the next session guesses from it.
      if (p.ctx === undefined) {
        startCtx = ctxOf(tokens, act.steps, p.est.prompt)
        await $.store.set('startCtx', startCtx)
      }
    }
    return out
  })

  // The band reads the model when it draws; this write is what makes it draw again after a switch.
  on('classic.PostModelSwitch', async ($, e, next) => {
    await update($, switched, () => e.to_model)
    return next(e)
  })

  on('command.run', { command: 'turnmeter' }, async $ => {
    const { isPlaced } = await $.ui.open({ id: PANE, title: 'Turns' })
    return { text: isPlaced ? 'Turns pane opened.' : table(await read($, turns)) }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Text, Button, Progress, Svg } = $.ui.resolve(e) as ReturnType<typeof $.ui.resolve> & { Svg?: ElementConstructor<SvgProps> }
    const est = await read($, pre)
    const act = await read($, last)
    const hn = await read($, hint)
    const isOn = await read($, haikuOn)
    const isHid = await read($, hidden)
    const isCmp = await read($, compact)
    const isModels = await read($, modelsOpen)
    const eff = await read($, effort)
    await read($, switched)
    const model = await $.session.model()
    const cur = familyOf(model)
    const sug = est && cur ? suggest(est, cur) : null
    const fit = sug?.fit && sug.fit !== cur ? sug.fit : null
    const use = fit ? <Button key="use" plain label={`Use ${fit}`} onPress={() => useModel($, fit)} /> : null
    const isDesk = e.surface !== 'terminal'
    // The terminal draws no Svg: it gets the letters in the logo's purple, and the text grid below.
    const logo = isDesk && Svg ? <Svg source={LOGO} alt="AT" width={18} height={18} /> : <Text color="#7F77DD" bold>AT</Text>
    const pill = (text: string, tone: string) => <Text color={tone} weight="medium">{text}</Text>
    // What the band is waiting on: Haiku's answer changes the next turn's figures, a running turn the last turn's.
    // The desktop draws a Progress as words alone, so there the mark is an image; the terminal's is its spinner.
    const wait = hn === 'pending' ? 'estimating' : e.props.isWorking ? 'turn running' : null
    const busy = !wait ? null : isDesk && Svg ? (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Svg source={spinnerSvg} alt="loading" width={14} height={14} />
        <Text dimColor>{wait}</Text>
      </Box>
    ) : (
      <Progress label={wait} />
    )
    // An icon button's label names it for a screen reader; the glyph is what is drawn.
    if (isHid)
      return (
        <Box flexDirection="row" gap={1} alignItems="center">
          {logo}
          <Box flexGrow={1} />
          {isDesk ? (
            <Button key="show" plain dimColor label="Show" onPress={() => toggleHidden($)} />
          ) : (
            <Button key="show" plain dimColor label="Show turnmeter" onPress={() => toggleHidden($)}>+</Button>
          )}
        </Box>
      )
    const [pt, pc, ps, pn] = preLine(est, cur)
    const [at, ac, as, an] = postLine(act)
    if (isDesk && Svg) {
      // The estimate the last turn was sent with: its row holds it.
      const rows = await read($, turns)
      const lastEst = rows[rows.length - 1]?.est ?? null
      const verdict = act ? verdictOf(act, lastEst) : null
      const level: Chip | undefined = est ? { text: est.level, tone: LEVEL_COLOR[est.level] ?? 'inactive' } : undefined
      const chips = pillsSvg([...(level ? [level] : []), ...(sug ? [{ text: sug.text, tone: sug.tone }] : [])])
      const dash = (v: string) => (v === '-' ? '–' : v)
      const source = !est ? 'type a draft to see an estimate' : !isOn ? 'from word rules' : hn === 'pending' ? 'Haiku is thinking…' : hn ? `Haiku: ${hn.kind} · ~${hn.steps} steps` : 'from word rules'
      const cards: Cards = {
        next: { source, level, stats: [dash(pc), dash(pt), dash(ps), dash(pn)], advice: sug ? { text: sug.long, tone: sug.tone } : undefined, note: sug?.note ?? '' },
        last: {
          split: act ? `read ${k(act.read)} · write ${k(act.write)} · out ${k(act.out)}` : 'no turn yet',
          verdict: verdict ? { text: verdict.text, tone: verdict.tone } : undefined,
          stats: [dash(ac), dash(at), dash(as), dash(an)],
          bar: act && lastEst && act.isJudged ? barOf(act.tokens, lastEst) : undefined,
          est: act && lastEst && act.isJudged ? `estimate was ${kspan(lastEst.lo, lastEst.hi)}` : '',
        },
      }
      // The card glows when its figures change: not on the first draw, and not when the draft is cleared.
      const figures = est ? cards.next.stats.join(' ') : ''
      if (shown !== undefined && figures && figures !== shown) {
        isGlowing = true
        glowTimer?.cancel()
        // Drawn again without the glow once it has played: an image shown anew later must not replay it.
        glowTimer = $.clock.after(GLOW_MS, () => {
          isGlowing = false
          void $.ui.invalidate('ui.render')
        })
      }
      shown = figures
      const top = est ? Math.max(...FAMILIES.map(f => costRange(est, f)[1])) || 1 : 1
      const tiles: Tile[] | undefined =
        isModels && est
          ? FAMILIES.map(f => {
              const [lo, hi] = costRange(est, f)
              return { name: `${f} ${VERSION[f]}`, tier: BEST[f], cost: rangeCost([lo, hi]), lo: lo / top, hi: hi / top, caption: f === cur ? 'current model' : 'switch ' + switchText(switchCost(est, f)), isCur: f === cur, isFit: sug?.fit === f }
            })
          : undefined
      const alt =
        `Next turn, ${source}: cost ${pc}, tokens ${pt}, time ${ps}, steps ${pn}${sug ? `. ${sug.long}, ${sug.note}` : ''}. ` +
        `Last turn: ${act ? `cost ${ac}, tokens ${at}, time ${as}, steps ${an}, ${verdict?.text ?? ''}` : 'none yet'}.` +
        (tiles ? ' Models: ' + tiles.map(m => `${m.name} ${m.cost}, ${m.isFit ? 'fits, ' : ''}${m.caption}`).join('; ') + '.' : '')
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" gap={1} alignItems="center">
            {logo}
            <Text weight="medium">{modelName(model)}</Text>
            {!isCmp && eff ? <Text dimColor>{`· ${eff} effort`}</Text> : null}
            {isCmp && chips.width > 1 ? <Svg source={chips.source} alt={`${est?.level ?? ''} task${sug ? ', ' + sug.text : ''}`} width={chips.width} height={20} /> : null}
            {use}
            {busy}
            {isCmp ? (
              <Box flexDirection="row" gap={1} flexShrink={1}>
                <Text dimColor>next</Text>
                <Text tabular weight="medium" wrap="truncate-end">{est ? (cur ? pc : pt) : 'type a draft'}</Text>
                {act ? <Text dimColor>· last</Text> : null}
                {act ? <Text tabular weight="medium" wrap="truncate-end">{act.usd === undefined ? at : ac}</Text> : null}
                {verdict?.short ? <Text color={verdict.tone}>{verdict.short}</Text> : null}
              </Box>
            ) : null}
            <Box flexGrow={1} />
            <Button key="ai" plain label={`AI estimate, ${isOn ? 'on' : 'off'}`} onPress={() => toggleHaiku($)}>
              <Box flexDirection="row" gap={1} alignItems="center">
                <Text dimColor={!isOn}>AI estimate</Text>
                <Svg source={switchSvg(isOn)} alt={isOn ? 'on' : 'off'} width={24} height={14} />
              </Box>
            </Button>
            {!isCmp ? <Button key="models" plain dimColor={!isModels} label="Models" onPress={() => toggleModels($)} /> : null}
            <Button key="turns" plain dimColor label="Turns" onPress={() => void $.ui.open({ id: PANE, title: 'Turns' })} />
            <Button key="view" plain dimColor label={isCmp ? 'Details' : 'Compact'} onPress={() => toggleCompact($)} />
            <Button key="hide" plain dimColor label="Hide" onPress={() => toggleHidden($)} />
          </Box>
          {!isCmp ? <Svg source={panelSvg(cards, tiles, isGlowing)} alt={alt} /> : null}
        </Box>
      )
    }
    const preShort = est ? `${kspan(est.lo, est.hi)} ${pc}` : '-'
    const postShort = act ? `${at} ${ac}` : '-'
    const hintText = hn === 'pending' ? 'thinking…' : hn && est ? `${hn.kind} · ~${hn.steps} steps · ${hn.level}` : 'waiting for a draft'
    const W = [6, 12, 14, 9]
    const WM = [10, 12, 14, 9]
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1} alignItems="center">
          {logo}
          <Text weight="medium">{modelName(model)}</Text>
          {!isCmp && eff ? <Text dimColor>{`· ${eff} effort`}</Text> : null}
          {sug ? pill(sug.text, sug.tone) : null}
          {est ? pill(est.level, LEVEL_COLOR[est.level] ?? 'inactive') : null}
          {use}
          {busy}
          {isCmp ? (
            <Box flexDirection="row" gap={1} flexShrink={1}>
              <Text dimColor>pre</Text>
              <Text tabular wrap="truncate-end">{preShort}</Text>
              <Text dimColor>· post</Text>
              <Text tabular wrap="truncate-end">{postShort}</Text>
            </Box>
          ) : null}
          <Box flexGrow={1} />
          <Button key="ai" plain dimColor={!isOn} label={`${isOn ? '●' : '○'} AI estimate`} onPress={() => toggleHaiku($)} />
          <Button key="turns" plain dimColor label="Turns pane" onPress={() => void $.ui.open({ id: PANE, title: 'Turns' })}>≡</Button>
          <Button key="view" plain dimColor label={isCmp ? 'Detailed view' : 'Compact view'} onPress={() => toggleCompact($)}>{isCmp ? '▾' : '▴'}</Button>
          <Button key="hide" plain dimColor label="Hide turnmeter" onPress={() => toggleHidden($)}>–</Button>
        </Box>
        {!isCmp && (
          <Box flexDirection="column" paddingLeft={3}>
            <Text mono dimColor>{cols(['', 'tokens', 'cost', 'time', 'steps'], W)}</Text>
            <Text mono>{cols(['pre', pt, pc, ps, pn], W)}</Text>
            <Box flexDirection="row">
              <Text mono>{cols(['post', at, ac, as, an], W)}</Text>
              {act && <Text color={markColor(act)}>{' ' + mark(act)}</Text>}
            </Box>
            {act && <Text mono dimColor>{cols(['', `read ${k(act.read)} · write ${k(act.write)} · out ${k(act.out)}`], W)}</Text>}
            {isOn && <Text mono dimColor>{cols(['AI', hintText], W)}</Text>}
            <Box flexDirection="row">
              <Text mono>{' '.repeat(6)}</Text>
              <Button key="models" plain dimColor label={isModels ? 'models ▾' : 'models ▸'} onPress={() => toggleModels($)} />
            </Box>
            {isModels && est && (
              <Box flexDirection="column">
                <Text mono dimColor>{cols(['model', 'best for', 'cost', 'switch'], WM)}</Text>
                {FAMILIES.map(f => {
                  const isCur = f === cur
                  return (
                    <Box key={'m-' + f} flexDirection="row">
                      <Text mono dimColor={!isCur} weight={isCur ? 'medium' : 'regular'}>{cols([(isCur ? '● ' : '  ') + f], WM)}</Text>
                      <Text mono color={LEVEL_COLOR[BEST[f]] ?? 'inactive'}>{cols([BEST[f]], [WM[1] ?? 12])}</Text>
                      <Text mono dimColor={!isCur}>{cols([rangeCost(costRange(est, f)), isCur ? 'now' : '+$' + cents(switchCost(est, f))], [WM[2] ?? 14, WM[3] ?? 9])}</Text>
                      {sug?.fit === f ? <Text mono color="success">fits</Text> : null}
                    </Box>
                  )
                })}
              </Box>
            )}
          </Box>
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const list = await read($, turns)
    const isOver = await read($, overOnly)
    if (list.length === 0) return <Text dimColor>No turns yet.</Text>
    const tokens = list.reduce((s, r) => s + r.act.tokens, 0)
    const cost = list.reduce((s, r) => s + (r.act.usd ?? 0), 0)
    const secs = list.reduce((s, r) => s + r.act.seconds, 0)
    const judged = list.filter(r => r.est && !r.act.isAborted)
    const pct = judged.length ? Math.round((judged.filter(r => r.act.isWithin).length / judged.length) * 100) + '%' : '-'
    const width = e.props.bodyColumns ?? 60
    // A docked pane is narrow: each turn then takes two lines, the prompt above its numbers.
    const isNarrow = width < 60
    const snip = isNarrow ? width - 4 : width - 38
    const W = isNarrow ? [3, 10, 6, 8, 5] : [4, snip + 1, 10, 7, 8, 6]
    const rows = [...list].reverse().filter(r => !isOver || (!r.act.isWithin && !r.act.isAborted))
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1}>
          <Text>{`${list.length} turn${list.length === 1 ? '' : 's'} · ${k(tokens)} · ${approx(cost)} · ${tm(secs)} · ${pct} in range`}</Text>
          <Box flexGrow={1} />
          <Button key="over" plain dimColor={!isOver} label="▲ only" onPress={() => update($, overOnly, v => !v)} />
        </Box>
        <Text mono dimColor>{cols(isNarrow ? ['#', 'est', 'act', 'cost', 'time'] : ['#', 'prompt', 'est', 'act', 'cost', 'time'], W)}</Text>
        {rows.map(r => {
          const [t, c, s] = postLine(r.act)
          const snippet = r.snippet.length > snip ? r.snippet.slice(0, snip - 1) + '…' : r.snippet
          const est = r.est ? span(k(r.est.lo), k(r.est.hi)) : '-'
          return isNarrow ? (
            <Box key={'t' + r.n} flexDirection="column">
              <Text dimColor wrap="truncate-end">{`${r.n}  ${snippet}`}</Text>
              <Box flexDirection="row">
                <Text mono>{cols(['', est, t, c, s], W)}</Text>
                <Text color={markColor(r.act)}>{mark(r.act)}</Text>
              </Box>
            </Box>
          ) : (
            <Box key={'t' + r.n} flexDirection="row">
              <Text mono>{cols([String(r.n), snippet, est, t, c, s], W)}</Text>
              <Text color={markColor(r.act)}>{mark(r.act)}</Text>
            </Box>
          )
        })}
      </Box>
    )
  })
}
