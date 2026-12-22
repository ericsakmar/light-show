import { isSelected, type Selection } from './clear'
import type { Flash, Show } from './show'

export interface QuantizeOptions {
  gridTicks: number
  /** 0 leaves flashes as played, 1 puts them exactly on the grid. */
  strength: number
  /** Whether to snap ends as well. If not, each flash keeps its length. */
  ends: boolean
}

export interface Quantized {
  show: Show
  /** How many flashes were in range. */
  count: number
  /** How many disappeared because they landed on the same spot as another. */
  merged: number
}

/** Snaps flashes to the grid, in the selection or everywhere. Fades aren't touched. */
export function quantize(show: Show, selection: Selection | null, options: QuantizeOptions): Quantized {
  const { gridTicks, strength, ends } = options
  const snap = (tick: number) => Math.round(tick / gridTicks) * gridTicks
  const blend = (from: number, to: number) => Math.round(from + (to - from) * strength)
  let count = 0

  const moved = show.flashes.map((flash): Flash => {
    if (selection && !isSelected(flash, selection)) return flash
    count++
    const start = blend(flash.start, snap(flash.start))
    const end = ends
      ? blend(flash.end, Math.max(snap(flash.end), snap(flash.start) + gridTicks))
      : start + flash.end - flash.start
    return { ...flash, start, end: Math.max(start + 1, end) }
  })
  if (count === 0) return { show, count, merged: 0 }

  // Tidy each light, so that nothing overlaps or shares a start.
  const flashes = show.lights.flatMap((_, light) => {
    const lane: Flash[] = []
    for (const flash of moved.filter((f) => f.light === light).sort((a, b) => a.start - b.start)) {
      const last = lane.at(-1)
      if (last && last.start === flash.start) {
        lane[lane.length - 1] = { ...last, end: Math.max(last.end, flash.end) }
        continue
      }
      if (last && last.end > flash.start) lane[lane.length - 1] = { ...last, end: flash.start }
      lane.push(flash)
    }
    return lane
  })
  flashes.sort((a, b) => a.start - b.start)
  const endTick = Math.max(show.endTick, ...flashes.map((f) => f.end))
  return { show: { ...show, flashes, endTick }, count, merged: moved.length - flashes.length }
}
