import { addPass } from './recorder'
import type { Fade, Flash, Show } from './show'

/** Flashes and fades picked one by one, by identity. */
export interface Items {
  flashes: Flash[]
  fades: Fade[]
}

export const NOTHING: Items = { flashes: [], fades: [] }
export const countItems = (items: Items) => items.flashes.length + items.fades.length

export interface Edited {
  show: Show
  /** The picked items as they are now. */
  items: Items
  /** Why this can't be done, in words for the user. */
  problem?: string
}

const startOf = (fade: Fade) => fade.points[0].tick
const endOf = (fade: Fade) => fade.points[fade.points.length - 1].tick

export function deleteItems(show: Show, items: Items): Show {
  return {
    ...show,
    flashes: show.flashes.filter((f) => !items.flashes.includes(f)),
    fades: show.fades.filter((f) => !items.fades.includes(f)),
  }
}

/** Moves items in time and between lights. Flashes shorten any they land on. Fades never overlap. */
export function moveItems(show: Show, items: Items, ticks: number, lights: number): Edited {
  const starts = [...items.flashes.map((f) => f.start), ...items.fades.map(startOf)]
  const rows = [...items.flashes, ...items.fades].map((f) => f.light)
  const dt = Math.max(Math.round(ticks), -Math.min(...starts))
  const dl = Math.min(show.lights.length - 1 - Math.max(...rows), Math.max(-Math.min(...rows), lights))
  const moved: Items = {
    flashes: items.flashes.map((f) => ({ ...f, light: f.light + dl, start: f.start + dt, end: f.end + dt })),
    fades: items.fades.map((f) => {
      const shift = (p: Fade['points'][number]) => ({ tick: p.tick + dt, value: p.value })
      return { light: f.light + dl, points: f.points.map(shift), ...(f.raw ? { raw: f.raw.map(shift) } : {}) }
    }),
  }
  const rest = deleteItems(show, items)
  const blocked = moved.fades.find((f) =>
    rest.fades.some((o) => o.light === f.light && startOf(o) < endOf(f) && startOf(f) < endOf(o)),
  )
  return {
    show: addPass(rest, { ...moved, notes: [] }),
    items: moved,
    ...(blocked ? { problem: `${show.lights[blocked.light].name} already has a fade there.` } : {}),
  }
}

/** Moves one end of a flash, stopping at the flashes on either side. */
export function resizeFlash(show: Show, flash: Flash, edge: 'start' | 'end', tick: number, shortest: number): Edited {
  const others = show.flashes.filter((f) => f.light === flash.light && f !== flash)
  const before = Math.max(0, ...others.filter((f) => f.end <= flash.start).map((f) => f.end))
  const after = Math.min(...others.filter((f) => f.start >= flash.end).map((f) => f.start), Infinity)
  const size = Math.min(shortest, flash.end - flash.start)
  const resized =
    edge === 'start'
      ? { ...flash, start: Math.round(Math.min(flash.end - size, Math.max(before, tick))) }
      : { ...flash, end: Math.round(Math.max(flash.start + size, Math.min(after, tick))) }
  return replaceFlashes(show, new Map([[flash, resized]]))
}

export function setBrightness(show: Show, flashes: Flash[], velocity: number): Edited {
  // Velocity 0 would mean "off" in MIDI.
  const value = Math.min(127, Math.max(1, Math.round(velocity)))
  return replaceFlashes(show, new Map(flashes.map((f) => [f, { ...f, velocity: value }])))
}

/** Adds a flash in the free space around a tick, up to one grid step long. */
export function addFlash(show: Show, light: number, tick: number, gridTicks: number): Edited | null {
  const lane = show.flashes.filter((f) => f.light === light)
  if (tick < 0 || lane.some((f) => f.start <= tick && tick < f.end)) return null
  const cell = Math.floor(tick / gridTicks) * gridTicks
  const start = Math.round(Math.max(cell, ...lane.filter((f) => f.end <= tick).map((f) => f.end)))
  const end = Math.round(Math.min(cell + gridTicks, ...lane.filter((f) => f.start > tick).map((f) => f.start)))
  if (end <= start) return null
  const items = { flashes: [{ light, start, end, velocity: 127, releaseVelocity: 64 }], fades: [] }
  return { show: addPass(show, { ...items, notes: [] }), items }
}

export function replaceFade(show: Show, old: Fade, fade: Fade): Edited {
  return {
    show: {
      ...show,
      fades: show.fades.map((f) => (f === old ? fade : f)),
      endTick: Math.max(show.endTick, endOf(fade)),
    },
    items: { flashes: [], fades: [fade] },
  }
}

/** The time a fade can stretch into without running into its neighbours. */
export function roomFor(show: Show, fade: Fade): { from: number; to: number } {
  const others = show.fades.filter((f) => f.light === fade.light && f !== fade)
  return {
    from: Math.max(0, ...others.filter((f) => startOf(f) < startOf(fade)).map(endOf)),
    to: Math.min(Infinity, ...others.filter((f) => startOf(f) > startOf(fade)).map(startOf)),
  }
}

function replaceFlashes(show: Show, changes: Map<Flash, Flash>): Edited {
  const flashes = show.flashes.map((f) => changes.get(f) ?? f).sort((a, b) => a.start - b.start)
  return {
    show: { ...show, flashes, endTick: Math.max(show.endTick, ...[...changes.values()].map((f) => f.end)) },
    items: { flashes: [...changes.values()], fades: [] },
  }
}
