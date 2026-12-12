// What the desktop draws: each block is one SVG image. An image cannot be measured or styled by the
// app, so widths come from a character table and colors follow the system's light or dark look.
// shortcut: an app theme that differs from the system's gets the wrong colors; pass the theme in once the engine tells it.

export type Tone = 'success' | 'warning' | 'error' | 'inactive'
export type Chip = { text: string; tone: Tone }
/** cost, tokens, time, steps */
export type Stats = [string, string, string, string]
export type Cards = {
  next: { source: string; level?: Chip; stats: Stats; advice?: Chip; note: string }
  /** bar: where the estimate began and ended and where the turn landed, each 0-1 of the track */
  last: { split: string; verdict?: Chip; stats: Stats; bar?: { lo: number; hi: number; at: number }; est: string }
}
/** lo, hi: the cost range as 0-1 of the dearest model's top */
export type Tile = { name: string; tier: string; cost: string; lo: number; hi: number; caption: string; isCur: boolean; isFit: boolean }

// The surface stretches an image to the band's width, so every size here scales with it.
const W = 900
const GAP = 6
const CARD_H = 107
const TILE_H = 95
const LABELS = ['cost', 'tokens', 'time', 'steps']
// The four stat columns' shares of a card: cost and tokens hold ranges, steps two digits.
const SHARES = [1.35, 1.2, 1, 0.7]

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif"
const STYLE =
  `text{font-family:${FONT};font-variant-numeric:tabular-nums}` +
  '.t{fill:#141413}.m{fill:#5E5D59}.card{fill:#141413;fill-opacity:.045}.trk{fill:#141413;fill-opacity:.1}.bnd{fill:#141413;fill-opacity:.3}' +
  '.edge{fill:none;stroke:#141413;stroke-opacity:.3}.ring{stroke:#F1F0EA;stroke-width:2}' +
  '.e{font-size:11px;font-weight:600;letter-spacing:.06em}.l{font-size:11px}.s{font-size:12px}.p{font-size:12px;font-weight:500}.f{font-size:11px;font-weight:600}' +
  '.v{font-size:16px;font-weight:600}.c{font-size:15px;font-weight:600}.n{font-size:13px;font-weight:500}.nb{font-size:13px;font-weight:600}' +
  '.success{fill:#2D6A3E}.warning{fill:#7A4A00}.error{fill:#A52A22}.inactive{fill:#5E5D59}' +
  '.success-b{fill:#D6E9DB}.warning-b{fill:#F6E3BF}.error-b{fill:#F6D7D3}.inactive-b{fill:#DFDDD4}' +
  '.on{fill:#534AB7}.off{fill:#8C8A82}.knob{fill:#fff}' +
  '@media (prefers-color-scheme:dark){.t{fill:#FAF9F5}.m{fill:#A3A199}.card{fill:#FAF9F5;fill-opacity:.05}.trk{fill:#FAF9F5;fill-opacity:.12}.bnd{fill:#FAF9F5;fill-opacity:.34}' +
  '.edge{stroke:#FAF9F5;stroke-opacity:.34}.ring{stroke:#373735}' +
  '.success{fill:#8FD3A5}.warning{fill:#EDBB77}.error{fill:#F4A39B}.inactive{fill:#C2C0B6}' +
  '.success-b{fill:#7FC797;fill-opacity:.16}.warning-b{fill:#E7B067;fill-opacity:.16}.error-b{fill:#F2958C;fill-opacity:.16}.inactive-b{fill:#FAF9F5;fill-opacity:.08}' +
  '.on{fill:#AFA9EC}.on+.knob{fill:#26215C}}'
// The Next turn card's glow: it plays once each time the image is drawn anew. It rests at nothing, so a
// viewer who asked for less motion sees no glow.
const GLOW =
  '.glow{opacity:0;animation:glow 1.4s ease-out}.gh{fill:none;stroke:#534AB7;stroke-width:10}.ge{fill:none;stroke:#534AB7;stroke-opacity:.7}' +
  '@keyframes glow{0%,100%{opacity:0}12%{opacity:1}}' +
  '@media (prefers-reduced-motion:reduce){.glow{animation:none}}' +
  '@media (prefers-color-scheme:dark){.gh,.ge{stroke:#AFA9EC}}'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const r1 = (n: number) => Math.round(n * 10) / 10
/** A text's width in px, near enough to place what follows it. */
export const widthOf = (s: string, size: number, isHeavy = false) => {
  let em = 0
  for (const ch of s) em += /[ .,:;·'|il!]/.test(ch) ? 0.28 : /[ftrjI()-]/.test(ch) ? 0.37 : /[mwMW→✓]/.test(ch) ? 0.88 : /[A-Z]/.test(ch) ? 0.67 : 0.57
  return em * size * (isHeavy ? 1.04 : 1)
}
/** The text, cut with an ellipsis where it would pass max px. */
export const fit = (s: string, size: number, max: number) => {
  if (widthOf(s, size) <= max) return s
  let out = s
  while (out.length > 1 && widthOf(out + '…', size) > max) out = out.slice(0, -1)
  return out.trimEnd() + '…'
}
const doc = (w: number, h: number, body: string, style = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${r1(w)}" height="${h}" viewBox="0 0 ${r1(w)} ${h}"><style>${STYLE}${style}</style>${body}</svg>`
const text = (cls: string, x: number, y: number, s: string, more = '') => `<text class="${cls}" x="${r1(x)}" y="${y}"${more}>${esc(s)}</text>`
// textLength holds the words to the width the pill was drawn for, whatever font the system picks.
const pill = (x: number, y: number, chip: Chip, isRight = false) => {
  const tw = Math.round(widthOf(chip.text, 12, true))
  const w = tw + 16
  const left = isRight ? x - w : x
  return { w, svg: `<rect class="${chip.tone}-b" x="${r1(left)}" y="${y}" width="${w}" height="20" rx="10"/>` + text(`p ${chip.tone}`, left + 8, y + 14, chip.text, ` textLength="${tw}"`) }
}

function card(x: number, w: number, title: string, meta: string, right: Chip | undefined, stats: Stats, foot: (left: number, right: number) => string, under = '') {
  const left = x + 12
  const end = x + w - 12
  const tw = Math.round(widthOf(title, 11, true) + title.length * 0.66)
  const p = right ? pill(end, 9, right, true) : { w: 0, svg: '' }
  const metaX = left + tw + 8
  const unit = (end - left - 8 * 3) / SHARES.reduce((a, b) => a + b, 0)
  let col = left
  const cells = stats.map((v, i) => {
    const out = text('l m', col, 46, LABELS[i] ?? '') + text('v t', col, 65, v)
    col += (SHARES[i] ?? 1) * unit + 8
    return out
  })
  return (
    `<rect class="card" x="${r1(x)}" y="0" width="${r1(w)}" height="${CARD_H}" rx="8"/>` +
    under +
    text('e m', left, 23, title, ` textLength="${tw}"`) +
    text('s m', metaX, 23, fit(meta, 12, end - (p.w ? p.w + 8 : 0) - metaX)) +
    p.svg +
    cells.join('') +
    foot(left, end)
  )
}

function cards(c: Cards, isGlow: boolean) {
  const w = (W - GAP) / 2
  // A soft band inside the card's edge and a line on it, cut to the card: the image ends at the card's side.
  const glow = isGlow
    ? `<clipPath id="nc"><rect width="${r1(w)}" height="${CARD_H}" rx="8"/></clipPath><filter id="nb"><feGaussianBlur stdDeviation="4"/></filter>` +
      `<g class="glow" clip-path="url(#nc)"><rect class="gh" filter="url(#nb)" width="${r1(w)}" height="${CARD_H}" rx="8"/>` +
      `<rect class="ge" x="0.5" y="0.5" width="${r1(w - 1)}" height="${CARD_H - 1}" rx="7.5"/></g>`
    : ''
  const next = card(0, w, 'NEXT TURN', c.next.source, c.next.level, c.next.stats, (left, end) => {
    const p = c.next.advice ? pill(left, 77, c.next.advice) : { w: 0, svg: '' }
    const x = left + (p.w ? p.w + 8 : 0)
    return p.svg + text('s m', x, 91, fit(c.next.note, 12, end - x))
  }, glow)
  const last = card(w + GAP, w, 'LAST TURN', c.last.split, c.last.verdict, c.last.stats, (left, end) => {
    const b = c.last.bar
    const track = 132
    const bar = b
      ? `<rect class="trk" x="${r1(left)}" y="84" width="${track}" height="6" rx="3"/>` +
        `<rect class="bnd" x="${r1(left + track * b.lo)}" y="84" width="${r1(Math.max(3, track * (b.hi - b.lo)))}" height="6" rx="3"/>` +
        `<circle class="${c.last.verdict?.tone ?? 'inactive'} ring" cx="${r1(left + track * b.at)}" cy="87" r="5"/>`
      : ''
    const x = left + (b ? track + 10 : 0)
    return bar + text('s m', x, 91, fit(c.last.est, 12, end - x))
  })
  return next + last
}

function tiles(list: Tile[], top: number) {
  const w = (W - GAP * (list.length - 1)) / list.length
  return list
    .map((m, i) => {
      const x = i * (w + GAP)
      const left = x + 12
      const end = x + w - 12
      const fw = Math.round(widthOf('fits', 11, true))
      const tag = m.isFit
        ? `<rect class="success-b" x="${r1(end - fw - 14)}" y="10" width="${fw + 14}" height="18" rx="9"/>` + text('f success', end - fw - 7, 23, 'fits', ` textLength="${fw}"`)
        : text('s m', end, 23, m.tier, ' text-anchor="end"')
      const span = end - left
      return (
        `<g transform="translate(0 ${top})">` +
        `<rect class="card" x="${r1(x)}" y="0" width="${r1(w)}" height="${TILE_H}" rx="8"/>` +
        (m.isCur ? `<rect class="edge" x="${r1(x + 0.5)}" y="0.5" width="${r1(w - 1)}" height="${TILE_H - 1}" rx="7.5"/><circle class="t" cx="${r1(left + 3)}" cy="19" r="3"/>` : '') +
        text(m.isCur ? 'nb t' : 'n t', left + (m.isCur ? 12 : 0), 23.5, m.name) +
        tag +
        text('c t', left, 48, m.cost) +
        `<rect class="trk" x="${r1(left)}" y="57" width="${r1(span)}" height="4" rx="2"/>` +
        `<rect class="${m.isFit ? 'success' : m.isCur ? 't' : 'bnd'}" x="${r1(left + span * m.lo)}" y="57" width="${r1(Math.max(4, span * (m.hi - m.lo)))}" height="4" rx="2"/>` +
        text('s m', left, 80, fit(m.caption, 12, span)) +
        '</g>'
      )
    })
    .join('')
}

/** The details: the next-turn and last-turn cards, and under them a tile per model when asked for. With isGlow the next-turn card glows once. */
export const panelSvg = (c: Cards, models?: Tile[], isGlow = false) =>
  doc(W, CARD_H + (models ? GAP + TILE_H : 0), cards(c, isGlow) + (models ? tiles(models, CARD_H + GAP) : ''), isGlow ? GLOW : '')

/** The compact row's pills, side by side; the width is what the row must leave them. */
export function pillsSvg(chips: Chip[]): { source: string; width: number } {
  let x = 0
  let body = ''
  for (const chip of chips) {
    const p = pill(x, 0, chip)
    body += p.svg
    x += p.w + GAP
  }
  const width = Math.max(1, x - GAP)
  return { source: doc(width, 20, body), width }
}

// The loading mark: an arc that turns on a ring. It rests as a still arc for a viewer who asked for less motion.
const SPIN =
  '.sr,.sa{fill:none;stroke-width:2}.sr{stroke:#141413;stroke-opacity:.15}.sa{stroke:#534AB7;stroke-linecap:round;transform-origin:7px 7px;animation:spin .9s linear infinite}' +
  '@keyframes spin{to{transform:rotate(360deg)}}' +
  '@media (prefers-reduced-motion:reduce){.sa{animation:none}}' +
  '@media (prefers-color-scheme:dark){.sr{stroke:#FAF9F5;stroke-opacity:.2}.sa{stroke:#AFA9EC}}'
export const spinnerSvg = doc(14, 14, '<circle class="sr" cx="7" cy="7" r="5"/><path class="sa" d="M7 2a5 5 0 0 1 5 5"/>', SPIN)

export const switchSvg = (isOn: boolean) =>
  doc(24, 14, `<rect class="${isOn ? 'on' : 'off'}" width="24" height="14" rx="7"/><circle class="knob" cx="${isOn ? 17 : 7}" cy="7" r="5"/>`)
