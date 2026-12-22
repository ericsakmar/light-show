import type { Selection } from './clear'
import { PPQ, type Marker, type Show } from './show'

/** The beat closest to a tick, and never before the show starts. */
export const nearestBeat = (tick: number) => Math.max(0, Math.round(tick / PPQ)) * PPQ

const withMarkers = (show: Show, markers: Marker[]): Show => ({ ...show, markers: markers.sort((a, b) => a.tick - b.tick) })

/** Adds a marker, unless there's already one there. Either way, returns the one at that tick. */
export function addMarker(show: Show, tick: number): { show: Show; marker: Marker; isNew: boolean } {
  const there = show.markers.find((m) => m.tick === tick)
  if (there) return { show, marker: there, isNew: false }
  const names = new Set(show.markers.map((m) => m.name))
  let n = 1
  while (names.has(`Section ${n}`)) n++
  const marker = { tick, name: `Section ${n}` }
  return { show: withMarkers(show, [...show.markers, marker]), marker, isNew: true }
}

/** Moves or renames a marker. Returns null if another one is already at that tick. */
export function changeMarker(show: Show, old: Marker, change: Partial<Marker>): { show: Show; marker: Marker } | null {
  const marker = { ...old, ...change }
  const rest = show.markers.filter((m) => m !== old)
  if (rest.some((m) => m.tick === marker.tick)) return null
  return { show: withMarkers(show, [...rest, marker]), marker }
}

export const deleteMarker = (show: Show, marker: Marker): Show => ({
  ...show,
  markers: show.markers.filter((m) => m !== marker),
})

/** Everything on all the lights from a marker to the next one, or to the end. */
export function sectionOf(show: Show, marker: Marker, end: number): Selection {
  const next = show.markers.find((m) => m.tick > marker.tick)
  return { from: marker.tick, to: Math.max(marker.tick + 1, next?.tick ?? end), lights: show.lights.map((_, i) => i) }
}
