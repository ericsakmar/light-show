import { parseMidi, type RawEvent } from './midiFile'
import { PPQ, type Fade, type FadePoint, type Flash, type LightSettings, type OtherEvent, type Show } from './show'

export interface ImportResult {
  show: Show
  /** Notes that don't belong to any light. They're kept, but not shown. */
  unmatchedNotes: number
}

export function importShow(data: Uint8Array, name: string, lights: LightSettings[]): ImportResult {
  const midi = parseMidi(data)
  const scale = PPQ / midi.ppq
  const toTick = (t: number) => Math.round(t * scale)

  const byNote = new Map(lights.map((l, i) => [(l.out.channel - 1) * 128 + l.out.note, i]))
  const byCc = new Map(lights.map((l, i) => [(l.out.channel - 1) * 128 + l.out.cc, i]))

  const flashes: Flash[] = []
  const curves: FadePoint[][] = lights.map(() => [])
  const other: OtherEvent[] = []
  let tempoUs: number | null = null
  let unmatchedNotes = 0
  let endTick = 0

  // Merge the tracks in time order. The sort is stable, so events on the same tick keep their order.
  const merged = midi.tracks
    .flatMap((t) => {
      endTick = Math.max(endTick, toTick(t.endTick))
      return t.events
    })
    .map((e) => ({ tick: toTick(e.tick), bytes: e.bytes }))
  const firstTrack = new Set(merged.slice(0, midi.tracks[0]?.events.length ?? 0))
  merged.sort((a, b) => a.tick - b.tick)

  const keep = (e: RawEvent) => {
    const track = e.bytes[0] === 0xff && firstTrack.has(e) ? 0 : 1
    other.push({ tick: e.tick, track, bytes: e.bytes })
  }

  const open = new Map<number, { event: RawEvent; light: number }[]>()
  for (const e of merged) {
    const [status, a, b] = e.bytes
    const kind = status >> 4
    const key = (status & 15) * 128 + a

    if (status === 0xff && a === 0x51) {
      const us = (e.bytes[3] << 16) | (e.bytes[4] << 8) | e.bytes[5]
      if (tempoUs !== null && tempoUs !== us) {
        throw new Error('This MIDI file changes tempo partway through. The editor needs one tempo for the whole song.')
      }
      tempoUs = us
    } else if ((kind === 9 || kind === 8) && byNote.has(key)) {
      if (kind === 9 && b > 0) {
        const waiting = open.get(key) ?? []
        waiting.push({ event: e, light: byNote.get(key)! })
        open.set(key, waiting)
      } else {
        const on = open.get(key)?.shift()
        if (!on) {
          keep(e)
          continue
        }
        flashes.push({
          light: on.light,
          start: on.event.tick,
          end: e.tick,
          velocity: on.event.bytes[2],
          releaseVelocity: kind === 8 ? b : null,
        })
      }
    } else if (kind === 0xb && byCc.has(key)) {
      curves[byCc.get(key)!].push({ tick: e.tick, value: b })
    } else {
      if (kind === 9 && b > 0) unmatchedNotes++
      keep(e)
    }
  }
  // Notes that never end can't be shown as flashes, but shouldn't be lost.
  for (const waiting of open.values()) for (const { event } of waiting) keep(event)

  flashes.sort((a, b) => a.start - b.start)
  other.sort((a, b) => a.tick - b.tick)
  const fades = curves.flatMap((points, light) =>
    splitFades(points, light, flashes.filter((f) => f.light === light)),
  )

  return {
    show: { name, tempoUs: tempoUs ?? 500_000, mp3Name: null, mp3Offset: 0, lights, flashes, fades, markers: [], other, endTick },
    unmatchedNotes,
  }
}

/**
 * MIDI has one long stream of values per light. Break it into separate fades wherever the light
 * rests at 0 for more than a beat, or a flash takes over between two values.
 */
export function splitFades(points: FadePoint[], light: number, flashes: Flash[]): Fade[] {
  const fades: Fade[] = []
  let current: FadePoint[] = []
  let f = 0
  for (const point of points) {
    const last = current.at(-1)
    if (last) {
      while (f < flashes.length && flashes[f].start < last.tick) f++
      const flashBetween = f < flashes.length && flashes[f].start < point.tick
      if (flashBetween || (last.value === 0 && point.tick - last.tick > PPQ)) {
        fades.push({ light, points: current })
        current = []
      }
    }
    current.push(point)
  }
  if (current.length) fades.push({ light, points: current })
  return fades
}
