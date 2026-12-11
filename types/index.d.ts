export type Kind = 'question' | 'small edit' | 'multi-file' | 'investigation'

/** How hard the task reads: it picks the model that fits it. */
export type Level = 'easy' | 'medium' | 'difficult'

export type Family = 'haiku' | 'sonnet' | 'opus' | 'fable'

/** Shares of a turn's tokens by how they are billed; the four sum to 1. */
export type Mix = { input: number; write: number; read: number; output: number }

/** The guess for a draft: whole-turn tokens and seconds, plus what it needs to price any model. */
export type Estimate = {
  kind: Kind
  level: Level
  prompt: number
  stepsLo: number
  stepsHi: number
  lo: number
  hi: number
  secLo: number
  secHi: number
  /** The context the turn starts on: each step re-reads it. */
  ctx: number
  mix: Mix
  /** What a cache write costs, as a multiple of the input price: 1.25 for a 5-minute cache, 2 for a 1-hour one. */
  writeX: number
}

/** What a finished turn took. `usd` is the session cost's change over the turn, an estimate. */
export type Actual = {
  tokens: number
  usd?: number
  seconds: number
  /** Model requests the turn made. */
  steps: number
  read: number
  /** Cache writes plus uncached input. */
  write: number
  out: number
  /** False when there was no estimate to judge against (a slash command). */
  isJudged: boolean
  isWithin: boolean
  isAborted: boolean
}

export type TurnRow = { n: number; snippet: string; est: Estimate | null; act: Actual }

export type Hint = { kind: Kind; steps: number; level: Level }

/** One finished turn, kept in `$.store` across sessions to learn from; never holds prompt text. */
export type Past = {
  kind: Kind
  level: Level
  steps: number
  /** The context the turn started on; 0 when that was only a guess. */
  ctx: number
  prompt: number
  tokens: number
  seconds: number
  mix: Mix
  /** True when most of the turn's cache writes were 1-hour ones. */
  isHour?: boolean
  usd?: number
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    'jak-turnmeter': {
      pre: Shaped<Estimate | null>
      last: Shaped<Actual | null>
      turns: Shaped<TurnRow[]>
      hint: Shaped<Hint | 'pending' | null>
      isHaikuOn: boolean
      isHidden: boolean
      isCompact: boolean
      isOverOnly: boolean
      isModelsOpen: boolean
      /** The effort the last main-loop step asked for. */
      effort: string | null
      /** The model the session last switched to; the band draws again when it changes. */
      model: string | null
    }
  }
}
