import type { Selection } from './clear'
import { lastAtOrBefore } from './lanes'
import { thinFade } from './recorder'
import { secToTick, type Fade, type FadePoint, type Show } from './show'

/** Seconds between the samples that get smoothed, and between the values written out. */
const STEP = 0.015
/** The widest blur, in seconds, at full strength. */
const WIDEST = 0.45
/** A change this big within this many samples is a sudden jump, and is kept exactly. */
const JUMP = 24
const JUMP_SAMPLES = 3
/** The light being off for this many samples is a deliberate gap. */
const DARK_SAMPLES = 7

export interface Smoothed {
  show: Show
  count: number
  /** The fades that were smoothed, as they are now. */
  fades: Fade[]
}

/** Smooths some fades, or the parts of them inside a selection. `amount` runs from 0 to 1. */
export function smoothFades(show: Show, where: Fade[] | Selection | null, amount: number): Smoothed {
  const done: Fade[] = []
  const step = secToTick(STEP, show.tempoUs)
  const fades = show.fades.map((fade) => {
    const { points } = fade
    let range = { from: -Infinity, to: Infinity }
    if (Array.isArray(where)) {
      if (!where.includes(fade)) return fade
    } else if (where) {
      if (!where.lights.includes(fade.light) || points[0].tick >= where.to || points.at(-1)!.tick <= where.from) return fade
      range = where
    }
    const result = smoothFade(fade, amount, step, range)
    done.push(result)
    return result
  })
  return { show: { ...show, fades }, count: done.length, fades: done }
}

/**
 * Always works from the raw recording, so smoothing again replaces the last result instead of adding
 * to it, and 0 gives back what was played.
 */
export function smoothFade(fade: Fade, amount: number, step: number, range = { from: -Infinity, to: Infinity }): Fade {
  const raw = fade.raw ?? fade.points
  const inside = (p: FadePoint) => p.tick >= range.from && p.tick < range.to
  const whole = raw.every(inside)
  const source = whole
    ? raw
    : [
        ...fade.points.filter((p) => p.tick < range.from),
        ...raw.filter(inside),
        ...fade.points.filter((p) => p.tick >= range.to),
      ]
  const first = source[0]
  const last = source[source.length - 1]
  if (amount <= 0) return { light: fade.light, points: fade.raw ? thinFade(source, step) : fade.points, raw }

  const count = Math.floor((last.tick - first.tick) / step) + 1
  if (count < 4) return { light: fade.light, points: fade.points, raw }
  const tickAt = (i: number) => first.tick + i * step
  const samples = sample(source, count, tickAt)
  const kept = findKept(samples)
  for (let i = 0; i < count; i++) if (tickAt(i) < range.from || tickAt(i) >= range.to) kept[i] = 1

  const smooth = Float64Array.from(samples)
  const turnSize = 5 + amount * 12
  for (let a = 0; a < count - 1; ) {
    if (kept[a] && kept[a + 1]) {
      a++
      continue
    }
    let b = a + 1
    while (b < count - 1 && !kept[b]) b++
    smoothRun(samples, smooth, a, b, turnSize, (amount * amount * WIDEST + 0.01) / STEP)
    a = b
  }

  const out: FadePoint[] = [first]
  let next = 1
  for (let i = 1; i < count; i++) {
    const tick = Math.round(tickAt(i))
    // Kept stretches use the original points, so jumps stay at exactly the right moment.
    const original = kept[i] && kept[i - 1]
    for (; next < source.length && source[next].tick <= tick; next++) if (original) out.push(source[next])
    if (!original) out.push({ tick, value: Math.round(smooth[i]) })
  }
  if (kept[count - 1]) out.push(...source.slice(next))
  const points = out.filter(
    (p, i) => p.tick >= first.tick && p.tick < last.tick && (i === 0 || p.value !== out[i - 1].value),
  )
  if (points.length === 0) points.push(first)
  points.push(last)
  return { light: fade.light, points, raw }
}

/** Reads the fade at even intervals, without missing a peak that falls between two of them. */
function sample(source: FadePoint[], count: number, tickAt: (i: number) => number): Float64Array {
  const samples = new Float64Array(count)
  samples[0] = source[0].value
  let done = lastAtOrBefore(source, tickAt(0), (p) => p.tick)
  if (done >= 0) samples[0] = source[done].value
  for (let i = 1; i < count; i++) {
    const at = lastAtOrBefore(source, tickAt(i), (p) => p.tick)
    const now = source[at].value
    let value = now
    for (let k = done + 1; k < at; k++) {
      const v = source[k].value
      if (v > Math.max(now, samples[i - 1]) ? v > value : v < Math.min(now, samples[i - 1]) && v < value) value = v
    }
    samples[i] = value
    done = at
  }
  return samples
}

/** Marks the samples that must stay as they are: sudden jumps, and stretches where the light is off. */
function findKept(samples: Float64Array): Uint8Array {
  const kept = new Uint8Array(samples.length)
  for (let i = 0; i + 1 < samples.length; i++) {
    let end = Math.min(samples.length - 1, i + JUMP_SAMPLES)
    if (Math.abs(samples[end] - samples[i]) < JUMP) continue
    let start = i
    while (samples[start + 1] === samples[i]) start++
    while (samples[end - 1] === samples[end]) end--
    kept.fill(1, start, end + 1)
  }
  for (let i = 0; i < samples.length; ) {
    let end = i
    while (end < samples.length && samples[end] === 0) end++
    if (end - i >= DARK_SAMPLES) kept.fill(1, i, end)
    i = Math.max(end, i + 1)
  }
  return kept
}

/** Smooths the samples from a to b, which both stay as they are, along with any real peaks between. */
function smoothRun(from: Float64Array, to: Float64Array, a: number, b: number, turnSize: number, sigma: number) {
  const turns = findTurns(from, a, b, turnSize)
  const stops = [a, ...turns, b]
  for (let i = 1; i < stops.length; i++) {
    // Curves level off at a peak, but run straight through the ends.
    smoothSpan(from, to, stops[i - 1], stops[i], i > 1, i < stops.length - 1, sigma)
  }
}

/** Finds where the fade really changes direction, ignoring wobbles smaller than `size`. */
function findTurns(samples: Float64Array, a: number, b: number, size: number): number[] {
  const turns: number[] = []
  let high = a
  let low = a
  let direction = 0
  for (let i = a + 1; i <= b; i++) {
    if (samples[i] > samples[high]) high = i
    if (samples[i] < samples[low]) low = i
    if (direction >= 0 && samples[high] - samples[i] >= size) {
      if (high > a) turns.push(high)
      direction = -1
      low = high = i
    } else if (direction <= 0 && samples[i] - samples[low] >= size) {
      if (low > a) turns.push(low)
      direction = 1
      low = high = i
    }
  }
  return turns.filter((t) => t < b)
}

function smoothSpan(
  from: Float64Array,
  to: Float64Array,
  a: number,
  b: number,
  levelStart: boolean,
  levelEnd: boolean,
  widest: number,
) {
  const length = b - a
  if (length < 2) return
  const sigma = Math.min(widest, length / 2)
  const reach = Math.min(length, Math.ceil(sigma * 3))
  const weights = Array.from({ length: reach + 1 }, (_, k) => Math.exp((-k * k) / (2 * sigma * sigma)))
  // Beyond each end, mirror the curve so it levels off, or flip it so it keeps its slope.
  const read = (i: number) => {
    if (i < a) return levelStart ? from[2 * a - i] : 2 * from[a] - from[2 * a - i]
    if (i > b) return levelEnd ? from[2 * b - i] : 2 * from[b] - from[2 * b - i]
    return from[i]
  }
  const blurred = new Float64Array(length + 1)
  let lowest = Infinity
  let highest = -Infinity
  for (let i = 0; i <= length; i++) {
    let sum = read(a + i) * weights[0]
    let total = weights[0]
    for (let k = 1; k <= reach; k++) {
      sum += (read(a + i - k) + read(a + i + k)) * weights[k]
      total += 2 * weights[k]
    }
    blurred[i] = sum / total
    lowest = Math.min(lowest, from[a + i])
    highest = Math.max(highest, from[a + i])
  }
  // Blurring lowers peaks, so stretch the result back to meet both ends.
  const [start, end] = [blurred[0], blurred[length]]
  const scale = (from[b] - from[a]) / (end - start)
  const stretch = Number.isFinite(scale) && scale > 0 && scale < 4
  for (let i = 1; i < length; i++) {
    const share = i / length
    const value = stretch
      ? from[a] + (blurred[i] - start) * scale
      : blurred[i] + (from[a] - start) * (1 - share) + (from[b] - end) * share
    to[a + i] = Math.min(highest, Math.max(lowest, value))
  }
}
