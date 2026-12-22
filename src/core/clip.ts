import { clearFades, clearFlashes, cutAfter, cutBefore, isSelected, type Selection } from './clear'
import { addPass } from './recorder'
import type { Fade, FadePoint, Flash, Show } from './show'

/** A copied stretch of time on some lights. Its times count from the start of the stretch. */
export interface Clip {
  length: number
  lights: number[]
  flashes: Flash[]
  fades: Fade[]
}

export function copy(show: Show, { from, to, lights }: Selection): Clip {
  const slice = (points: FadePoint[]) =>
    cutBefore(cutAfter(points, from), to).map((p) => ({ tick: p.tick - from, value: p.value }))
  return {
    length: to - from,
    lights,
    // A flash played a little early belongs to the stretch, so its start can be just below 0.
    flashes: show.flashes
      .filter((f) => isSelected(f, { from, to, lights }))
      .map((f) => ({ ...f, start: f.start - from, end: f.end - from })),
    fades: show.fades
      .filter((f) => lights.includes(f.light))
      .flatMap((f) => {
        const points = slice(f.points)
        if (!points.some((p) => p.value > 0)) return []
        const raw = f.raw && slice(f.raw)
        return [{ light: f.light, points, ...(raw?.length ? { raw } : {}) }]
      }),
  }
}

export const isEmpty = (clip: Clip) => clip.flashes.length + clip.fades.length === 0

/** Makes a stretch of the show match the clip, replacing what those lights did there. */
export function paste(show: Show, clip: Clip, at: number): { show: Show; selection: Selection } {
  const selection = { from: at, to: at + clip.length, lights: clip.lights }
  const cleared = clearFades(clearFlashes(show, selection), selection)
  const shift = (points: FadePoint[]) => points.map((p) => ({ tick: p.tick + at, value: p.value }))
  return {
    show: addPass(cleared, {
      flashes: clip.flashes.map((f) => ({ ...f, start: Math.max(0, f.start + at), end: f.end + at })),
      fades: clip.fades.map((f) => ({ ...f, points: shift(f.points), ...(f.raw ? { raw: shift(f.raw) } : {}) })),
      notes: [],
    }),
    selection,
  }
}
