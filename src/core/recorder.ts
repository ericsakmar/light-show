import { buildLanes, type Lane } from './lanes'
import { secToTick, type Fade, type FadePoint, type Flash, type Show } from './show'

/** Fade values are written at most this often, in seconds. */
const FADE_SPACING = 0.015
/** A flash played and released this long before the pass starts still counts as being on its first beat, in seconds. */
const EARLY = 0.25

export interface Pass {
  flashes: Flash[]
  fades: Fade[]
  /** Things the user should know, in words. */
  notes: string[]
}

interface HeldKey {
  flash: Flash
  /** Where it was really pressed, which may be before the pass starts. */
  pressed: number
}

/** Collects one recording pass. Times are ticks, and may be before the start during a count-in or lead-in. */
export class Recorder {
  /** What's been played so far, ready to draw. Updated in place. */
  readonly lanes: Lane[]
  private existing: Lane[]
  private held: (HeldKey | null)[]
  private fading: boolean[]
  private notes: string[] = []
  private show: Show
  /** Nothing is recorded before this tick. */
  private start: number

  constructor(show: Show, startsAt = 0) {
    this.show = show
    this.start = Math.max(0, Math.round(startsAt))
    this.existing = buildLanes(show)
    this.lanes = show.lights.map(() => ({ flashes: [], latestEnd: [], fadeTicks: [], fadeValues: [], fadeSpans: [] }))
    this.held = show.lights.map(() => null)
    this.fading = show.lights.map(() => false)
  }

  key(light: number, down: boolean, at: number) {
    this.advance(at)
    const lane = this.lanes[light]
    const held = this.held[light]
    if (down && !held) {
      const start = this.toTick(at)
      const last = lane.flashes.at(-1)
      if (last && last.end > start) {
        if (last.start >= start) this.dropLastFlash(lane)
        else last.end = lane.latestEnd[lane.latestEnd.length - 1] = start
      }
      const flash = { light, start, end: start + 1, velocity: 127, releaseVelocity: 64 }
      this.held[light] = { flash, pressed: at }
      lane.flashes.push(flash)
      lane.latestEnd.push(flash.end)
    } else if (!down && held) {
      this.held[light] = null
      if (at > this.start) return
      // Played entirely before the start: move it onto the start, or drop it if it was well before.
      if (this.start - held.pressed > secToTick(EARLY, this.show.tempoUs)) return this.dropLastFlash(lane)
      held.flash.end = this.start + Math.max(1, Math.round(at - held.pressed))
      lane.latestEnd[lane.latestEnd.length - 1] = held.flash.end
    }
  }

  /** Returns false if the light already has a fade here, which is never recorded over. */
  slider(light: number, value: number, at: number): boolean {
    this.advance(at)
    const lane = this.lanes[light]
    const tick = this.toTick(at)
    if (this.existing[light].fadeSpans.some((s) => s.start <= tick && tick <= s.end)) {
      this.note(`${this.show.lights[light].name} already has a fade here. Clear it first.`)
      return false
    }
    if (!this.fading[light]) {
      if (value === 0) return true
      this.fading[light] = true
      lane.fadeSpans.push({ start: tick, end: tick })
    } else if (tick === this.start && at < this.start) {
      // Not started yet, so only the latest position matters.
      lane.fadeTicks.pop()
      lane.fadeValues.pop()
      if (value === 0) {
        this.fading[light] = false
        lane.fadeSpans.pop()
        return true
      }
    }
    this.addPoint(light, Math.max(tick, lane.fadeSpans.at(-1)!.start), value)
    if (value === 0) this.fading[light] = false
    return true
  }

  /** Brings held keys and moving fades up to the present. */
  advance(now: number) {
    const tick = this.toTick(now)
    this.lanes.forEach((lane, light) => {
      const held = this.held[light]
      if (held) {
        held.flash.end = Math.max(held.flash.start + 1, tick)
        lane.latestEnd[lane.latestEnd.length - 1] = held.flash.end
      }
      if (!this.fading[light]) return
      const span = lane.fadeSpans.at(-1)!
      const next = this.existing[light].fadeSpans.find((s) => s.start > span.start)
      if (next && next.start <= tick) {
        this.addPoint(light, Math.max(lane.fadeTicks.at(-1)!, next.start - 1), 0)
        this.fading[light] = false
        this.note(`${this.show.lights[light].name} already has a fade here. Clear it first.`)
      } else {
        span.end = Math.max(span.end, tick)
      }
    })
  }

  finish(now: number): Pass {
    // Stopped during the count-in or lead-in, so there's nothing to keep.
    if (Math.round(now) <= this.start) return { flashes: [], fades: [], notes: [] }
    this.advance(now)
    const tick = this.toTick(now)
    const fades: Fade[] = []
    this.lanes.forEach((lane, light) => {
      if (this.held[light]) this.key(light, false, now)
      if (this.fading[light]) {
        this.addPoint(light, Math.max(tick, lane.fadeTicks.at(-1)! + 1), 0)
        this.fading[light] = false
        this.note(`${this.show.lights[light].name}’s slider was still up, so its fade was ended at 0.`)
      }
      let i = 0
      for (const span of lane.fadeSpans) {
        const raw: FadePoint[] = []
        // A fade that ends and one that starts can share a tick, so stop at the 0 that ended it.
        while (i < lane.fadeTicks.length && lane.fadeTicks[i] <= span.end) {
          raw.push({ tick: lane.fadeTicks[i], value: lane.fadeValues[i] })
          if (lane.fadeValues[i++] === 0) break
        }
        fades.push({ light, points: thinFade(raw, secToTick(FADE_SPACING, this.show.tempoUs)), raw })
      }
    })
    return { flashes: this.lanes.flatMap((l) => l.flashes), fades, notes: this.notes }
  }

  private toTick(at: number) {
    return Math.max(this.start, Math.round(at))
  }

  private addPoint(light: number, tick: number, value: number) {
    const lane = this.lanes[light]
    lane.fadeTicks.push(tick)
    lane.fadeValues.push(value)
    lane.fadeSpans.at(-1)!.end = tick
  }

  private dropLastFlash(lane: Lane) {
    lane.flashes.pop()
    lane.latestEnd.pop()
  }

  private note(text: string) {
    if (!this.notes.includes(text)) this.notes.push(text)
  }
}

/** Drops repeated values and spaces the rest out. The first and last points always stay where they are. */
export function thinFade(points: FadePoint[], spacing: number): FadePoint[] {
  if (points.length === 0) return []
  const last = points[points.length - 1]
  const out = [points[0]]
  let waiting: FadePoint | null = null
  const flush = (before: number) => {
    if (!waiting) return
    const tick = Math.max(waiting.tick, Math.ceil(out[out.length - 1].tick + spacing))
    if (tick >= before) return
    if (waiting.value !== out[out.length - 1].value) out.push({ tick, value: waiting.value })
    waiting = null
  }
  for (const point of points.slice(1, -1)) {
    flush(point.tick)
    waiting = point
  }
  flush(last.tick)
  if (points.length > 1) out.push({ ...last, tick: Math.max(last.tick, out[out.length - 1].tick + 1) })
  return out
}

/** Adds a pass to the show. Where a new flash overlaps an old one, the old one is shortened. */
export function addPass(show: Show, pass: Pass): Show {
  let old = show.flashes
  for (const added of pass.flashes) {
    old = old.flatMap((flash) => {
      if (flash.light !== added.light || flash.end <= added.start || flash.start >= added.end) return [flash]
      if (flash.start < added.start) return [{ ...flash, end: added.start }]
      if (flash.end > added.end) return [{ ...flash, start: added.end }]
      return []
    })
  }
  const flashes = [...old, ...pass.flashes].sort((a, b) => a.start - b.start)
  const fades = [...show.fades, ...pass.fades]
  let endTick = show.endTick
  for (const f of pass.flashes) endTick = Math.max(endTick, f.end)
  for (const f of pass.fades) endTick = Math.max(endTick, f.points.at(-1)!.tick)
  return { ...show, flashes, fades, endTick }
}
