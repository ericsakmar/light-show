import type { Fade, FadePoint, Flash, Show } from './show'

export interface Selection {
  /** Ticks. */
  from: number
  to: number
  /** Lights, by position in the list. */
  lights: number[]
}

/** A flash belongs to a selection if its middle does, so ones played slightly early or late still count. */
export function isSelected(flash: Flash, { from, to, lights }: Selection): boolean {
  const middle = (flash.start + flash.end) / 2
  return lights.includes(flash.light) && middle >= from && middle < to
}

export function clearFlashes(show: Show, selection: Selection): Show {
  return {
    ...show,
    flashes: show.flashes.filter((f) => !isSelected(f, selection)),
  }
}

/** Removes fades from a stretch of time, so that they leave the lights off there. */
export function clearFades(show: Show, { from, to, lights }: Selection): Show {
  const fades = show.fades.flatMap((fade): Fade[] => {
    if (!lights.includes(fade.light) || fade.points[0].tick >= to) return [fade]
    // A light left on by an earlier fade counts too, unless another fade takes over first.
    if (fade.points.at(-1)!.tick < from && (fade.points.at(-1)!.value === 0 || !isLastBefore(show, fade, from))) {
      return [fade]
    }
    const before = cutBefore(fade.points, from)
    const after = cutAfter(fade.points, to)
    const part = (points: FadePoint[], raw?: FadePoint[]): Fade[] =>
      points.length ? [{ light: fade.light, points, ...(raw?.length ? { raw } : {}) }] : []
    return [
      ...part(before, fade.raw && cutBefore(fade.raw, from)),
      ...part(after, fade.raw && cutAfter(fade.raw, to)),
    ]
  })
  return { ...show, fades }
}

function isLastBefore(show: Show, fade: Fade, tick: number) {
  const start = fade.points[0].tick
  return !show.fades.some((f) => f.light === fade.light && f.points[0].tick > start && f.points[0].tick < tick)
}

/** The part of a fade before a tick, ending at 0. */
export function cutBefore(points: FadePoint[], from: number): FadePoint[] {
  const kept = points.filter((p) => p.tick < from)
  if (kept.length && kept.at(-1)!.value > 0) kept.push({ tick: from, value: 0 })
  return kept
}

/** The part of a fade from a tick onwards, starting at the value it had reached. */
export function cutAfter(points: FadePoint[], to: number): FadePoint[] {
  const kept = points.filter((p) => p.tick >= to)
  if (!kept.length) return []
  const held = points.findLast((p) => p.tick < to)?.value ?? 0
  if (kept[0].tick > to && held > 0) kept.unshift({ tick: to, value: held })
  return kept
}
