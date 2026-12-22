const BASE = 128
const STEP = 4

/** Peak levels at several zoom levels, so drawing any width of the song is quick. */
export class Peaks {
  private levels: Float32Array[]
  private sampleRate: number

  constructor(channels: Float32Array[], sampleRate: number) {
    this.sampleRate = sampleRate
    const length = channels[0]?.length ?? 0
    let level = new Float32Array(Math.ceil(length / BASE))
    for (const samples of channels) {
      for (let i = 0; i < length; i++) {
        const v = Math.abs(samples[i])
        const slot = (i / BASE) | 0
        if (v > level[slot]) level[slot] = v
      }
    }
    this.levels = [level]
    while (level.length > 1024) {
      const next = new Float32Array(Math.ceil(level.length / STEP))
      for (let i = 0; i < level.length; i++) {
        const slot = (i / STEP) | 0
        if (level[i] > next[slot]) next[slot] = level[i]
      }
      this.levels.push(next)
      level = next
    }
  }

  /** The loudest sample between two times in the mp3, 0–1. */
  between(fromSec: number, toSec: number): number {
    let from = (fromSec * this.sampleRate) / BASE
    let to = (toSec * this.sampleRate) / BASE
    let n = 0
    while (to - from > STEP * 2 && n < this.levels.length - 1) {
      from /= STEP
      to /= STEP
      n++
    }
    const level = this.levels[n]
    const first = Math.max(0, Math.floor(from))
    const last = Math.min(level.length, Math.max(Math.floor(from) + 1, Math.ceil(to)))
    let peak = 0
    for (let i = first; i < last; i++) if (level[i] > peak) peak = level[i]
    return peak
  }
}

/**
 * Finds where the music starts and ends, skipping silence, hiss and stray clicks.
 * It's a first guess for the user to check, not an exact answer.
 */
export function findMusic(channels: Float32Array[], sampleRate: number): { start: number; end: number } {
  const length = channels[0]?.length ?? 0
  const size = Math.max(1, Math.round(sampleRate * 0.005))
  const count = Math.floor(length / size)
  if (count === 0) return { start: 0, end: length / sampleRate }

  const loudness = new Float32Array(count)
  for (let w = 0; w < count; w++) {
    let sum = 0
    for (const samples of channels) {
      for (let i = w * size; i < (w + 1) * size; i++) sum += samples[i] * samples[i]
    }
    loudness[w] = Math.sqrt(sum / (size * channels.length))
  }
  const typicalLoud = loudness.slice().sort()[Math.floor(count * 0.95)]
  const threshold = typicalLoud * 0.03
  if (threshold === 0) return { start: 0, end: length / sampleRate }

  // Real music keeps going: at least half of the next 100 ms has to be above the threshold too.
  const RUN = 20
  const sustained = (w: number, direction: 1 | -1) => {
    if (loudness[w] <= threshold) return false
    let above = 0
    for (let k = 0; k < RUN; k++) if (loudness[w + k * direction] > threshold) above++
    return above >= RUN / 2
  }
  let first = 0
  while (first < count && !sustained(first, 1)) first++
  if (first === count) return { start: 0, end: length / sampleRate }
  let last = count - 1
  while (last > first && !sustained(last, -1)) last--

  // Narrow the start down from a 5 ms window to a sample.
  let start = first * size
  const isLoud = (i: number) => channels.some((samples) => Math.abs(samples[i]) > threshold)
  while (start < (first + 1) * size && !isLoud(start)) start++
  return { start: start / sampleRate, end: ((last + 1) * size) / sampleRate }
}
