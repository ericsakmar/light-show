import { thinFade } from './recorder'
import type { Fade, FadePoint } from './show'

/** A corner of a fade's shape, for dragging. */
export interface Handle {
  tick: number
  value: number
  /** The fade point this value comes from. */
  index: number
  /** True at the end of a hold, which is later than the point that set the value. */
  held: boolean
}

/** How far the lines between handles may stray from the fade, out of 127. */
const TOLERANCE = 3
/** A bigger jump after a longer wait than this is a step, not part of a slope. */
const STEP_SIZE = 5
const STEP_WAIT = 100

const isStep = (a: FadePoint, b: FadePoint) =>
  Math.abs(b.value - a.value) > STEP_SIZE && b.tick - a.tick > STEP_WAIT

/** Finds the few corners that describe a fade, however many points it has. */
export function handlesOf(fade: Fade): Handle[] {
  const corners: Handle[] = []
  fade.points.forEach((p, index) => {
    const last = fade.points[index - 1]
    if (last && isStep(last, p)) {
      corners.push({ tick: p.tick, value: last.value, index: index - 1, held: true })
    }
    corners.push({ ...p, index, held: false })
  })
  return simplify(corners, TOLERANCE)
}

const lineAt = (a: FadePoint, b: FadePoint, tick: number) =>
  b.tick === a.tick ? a.value : a.value + ((b.value - a.value) * (tick - a.tick)) / (b.tick - a.tick)

/** Drops points that sit close to a straight line between the ones kept. */
export function simplify<T extends FadePoint>(points: T[], tolerance: number): T[] {
  if (points.length < 3) return points
  const keep = new Set([0, points.length - 1])
  const todo = [[0, points.length - 1]]
  while (todo.length) {
    const [a, b] = todo.pop()!
    let worst = tolerance
    let at = -1
    for (let i = a + 1; i < b; i++) {
      const error = Math.abs(points[i].value - lineAt(points[a], points[b], points[i].tick))
      if (error > worst) {
        worst = error
        at = i
      }
    }
    if (at < 0) continue
    keep.add(at)
    todo.push([a, at], [at, b])
  }
  return points.filter((_, i) => keep.has(i))
}

/** The values between two points on a straight line, not including the points themselves. */
export function ramp(a: FadePoint, b: FadePoint, spacing: number): FadePoint[] {
  const out: FadePoint[] = []
  let last = Math.round(a.value)
  for (let tick = a.tick + spacing; tick < b.tick - spacing / 2; tick += spacing) {
    const at = Math.round(tick)
    const value = Math.round(lineAt(a, b, at))
    if (value !== last) out.push({ tick: at, value })
    last = value
  }
  return out
}

/** Moves one end of a fade, stretching or squeezing the whole shape to fit. */
export function stretchFade(
  fade: Fade,
  edge: 'start' | 'end',
  tick: number,
  room: { from: number; to: number },
  spacing: number,
): Fade {
  const { points } = fade
  const from = points[0].tick
  const to = points[points.length - 1].tick
  if (to === from) return fade
  const shortest = Math.min(to - from, Math.ceil(spacing * 2))
  const start = edge === 'start' ? Math.round(Math.min(to - shortest, Math.max(room.from, tick))) : from
  const end = edge === 'end' ? Math.round(Math.max(from + shortest, Math.min(room.to, tick))) : to
  const scale = (end - start) / (to - from)
  if (scale === 1) return fade
  const fit = (list: FadePoint[]) =>
    list.map((p) => ({ tick: Math.round(start + (p.tick - from) * scale), value: p.value }))

  const fitted = fit(points)
  const smooth =
    scale < 1
      ? thinFade(fitted, spacing)
      : // Slopes need more values now that they last longer. Steps stay as they are.
        fitted.flatMap((p, i) => (i === 0 || isStep(points[i - 1], points[i]) ? [p] : [...ramp(fitted[i - 1], p, spacing), p]))
  return { light: fade.light, points: smooth, ...(fade.raw ? { raw: fit(fade.raw) } : {}) }
}

/** Adds a handle partway along the shape. Returns the new list and where the handle went. */
export function addHandle(fade: Fade, handles: Handle[], tick: number): { handles: Handle[]; at: number } {
  const index = Math.max(0, fade.points.findLastIndex((p) => p.tick <= tick))
  const next = handles.findIndex((h) => h.tick > tick)
  const at = next < 0 ? handles.length - 1 : Math.max(1, next)
  const handle = { tick, value: fade.points[index].value, index, held: true }
  return { handles: [...handles.slice(0, at), handle, ...handles.slice(at)], at }
}

/** Moves one handle, drawing straight lines to its neighbours. The rest of the fade stays as it was. */
export function moveHandle(
  fade: Fade,
  handles: Handle[],
  n: number,
  to: FadePoint,
  room: { from: number; to: number },
  spacing: number,
): { fade: Fade; handles: Handle[] } {
  const a = handles[n - 1] as Handle | undefined
  const c = handles[n + 1] as Handle | undefined
  const tick = Math.round(Math.min(c?.tick ?? room.to, Math.max(a?.tick ?? room.from, to.tick)))
  const moved = { tick, value: Math.round(Math.min(127, Math.max(0, to.value))) }
  const points = [
    ...(a ? fade.points.slice(0, a.index + 1) : []),
    ...(a ? ramp(a, moved, spacing) : []),
    moved,
    ...(c ? ramp(moved, c, spacing) : []),
    ...(c?.held ? [{ tick: c.tick, value: c.value }] : []),
    ...(c ? fade.points.slice(c.held ? c.index + 1 : c.index) : []),
  ]
  return {
    // A repeated value changes nothing, except at the very end where it marks how long the fade lasts.
    fade: {
      light: fade.light,
      points: points.filter((p, i) => i === 0 || i === points.length - 1 || p.value !== points[i - 1].value),
    },
    handles: handles.map((h, i) => (i === n ? { ...h, ...moved } : h)),
  }
}
