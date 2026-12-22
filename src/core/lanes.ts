import type { Fade, Flash, Show } from './show'

/** One light's flashes and fades, arranged for fast lookup while playing and drawing. */
export interface Lane {
  flashes: Flash[]
  /** latestEnd[i] is the latest end among flashes 0..i. */
  latestEnd: number[]
  fadeTicks: number[]
  fadeValues: number[]
  /** Start and end tick of each fade. */
  fadeSpans: { start: number; end: number; fade?: Fade }[]
}

export function buildLanes(show: Show): Lane[] {
  return show.lights.map((_, light) => {
    const flashes = show.flashes.filter((f) => f.light === light).sort((a, b) => a.start - b.start)
    const latestEnd: number[] = []
    for (const f of flashes) latestEnd.push(Math.max(f.end, latestEnd.at(-1) ?? 0))

    const fades = show.fades
      .filter((f) => f.light === light && f.points.length > 0)
      .sort((a, b) => a.points[0].tick - b.points[0].tick)
    const points = fades.flatMap((f) => f.points)
    return {
      flashes,
      latestEnd,
      fadeTicks: points.map((p) => p.tick),
      fadeValues: points.map((p) => p.value),
      fadeSpans: fades.map((f) => ({ start: f.points[0].tick, end: f.points.at(-1)!.tick, fade: f })),
    }
  })
}

/** Index of the last item that is <= x in a sorted list, or -1. */
export function lastAtOrBefore<T>(list: T[], x: number, get: (item: T) => number): number {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (get(list[mid]) <= x) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

const same = (x: number) => x

export function fadeLevel(lane: Lane, tick: number): number {
  const i = lastAtOrBefore(lane.fadeTicks, tick, same)
  return i < 0 ? 0 : lane.fadeValues[i]
}

export function flashLevel(lane: Lane, tick: number): number {
  let level = 0
  for (let i = lastAtOrBefore(lane.flashes, tick, (f) => f.start); i >= 0 && lane.latestEnd[i] > tick; i--) {
    if (lane.flashes[i].end > tick) level = Math.max(level, lane.flashes[i].velocity)
  }
  return level
}

/**
 * How bright the light is, 0–127. When a flash and a fade overlap, the brighter one wins.
 * What the real rig does is still an open question.
 */
export const lightLevel = (lane: Lane, tick: number) => Math.max(fadeLevel(lane, tick), flashLevel(lane, tick))
