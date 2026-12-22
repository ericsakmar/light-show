import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { importShow } from './importShow'
import { buildLanes, fadeLevel } from './lanes'
import { Recorder } from './recorder'
import { smoothFades } from './smooth'
import { DEFAULT_LIGHTS, emptyShow, type Fade, type Show } from './show'

let seed = 11
const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1
const blank = emptyShow('Test') // 120 BPM: 1920 ticks a second.
const make = (...fades: Fade[]): Show => ({ ...blank, fades })
const level = (show: Show, tick: number) => fadeLevel(buildLanes(show)[0], tick)

/** Records a shape the way a shaky hand on a 7-bit knob would play it. */
function play(shape: (sec: number) => number, seconds: number, shake = 3) {
  const r = new Recorder(blank)
  let last = -1
  for (let t = 0; t < seconds; t += 0.01) {
    const value = Math.min(127, Math.max(1, Math.round(shape(t) + random() * shake)))
    if (value !== last) r.slider(0, value, 1920 * (1 + t))
    last = value
  }
  return make(...r.finish(1920 * (1 + seconds)).fades)
}
const swell = (t: number) => 60 - 58 * Math.cos((t * Math.PI) / 2)

/** Counts changes of direction, ignoring repeats. */
const wobbles = (f: Fade) => {
  const steps = f.points.slice(1).map((p, i) => Math.sign(p.value - f.points[i].value)).filter(Boolean)
  return steps.slice(1).filter((s, i) => s !== steps[i]).length
}
const top = (f: Fade) => Math.max(...f.points.map((p) => p.value))

describe('smoothing', () => {
  const show = play(swell, 4)
  const [played] = show.fades

  it('removes the shake but follows the shape', () => {
    const [smooth] = smoothFades(show, null, 0.5).show.fades
    expect(wobbles(played)).toBeGreaterThan(30)
    expect(wobbles(smooth)).toBeLessThanOrEqual(3)
    for (let t = 0.1; t < 3.9; t += 0.1) {
      expect(Math.abs(level(make(smooth), 1920 * (1 + t)) - swell(t))).toBeLessThan(8)
    }
  })

  it('keeps the start, end and peak', () => {
    for (const amount of [0.1, 0.5, 1]) {
      const [smooth] = smoothFades(show, null, amount).show.fades
      expect(smooth.points[0]).toEqual(played.raw![0])
      expect(smooth.points.at(-1)).toEqual(played.raw!.at(-1))
      expect(top(smooth)).toBe(Math.max(...played.raw!.map((p) => p.value)))
    }
  })

  it('starts from the original every time', () => {
    const once = smoothFades(show, null, 0.8).show
    expect(smoothFades(once, null, 0.3).show.fades).toEqual(smoothFades(show, null, 0.3).show.fades)
    expect(smoothFades(once, null, 0).show.fades).toEqual(show.fades)
  })

  it('leaves a straight line straight', () => {
    const line = play((t) => 120 - 30 * t, 4, 0)
    const [smooth] = smoothFades(line, null, 1).show.fades
    for (let t = 0.1; t < 3.9; t += 0.1) expect(Math.abs(level(make(smooth), 1920 * (1 + t)) - (120 - 30 * t))).toBeLessThan(2)
  })

  it('keeps sudden jumps and dark gaps exactly', () => {
    const jumpy: Fade = {
      light: 0,
      points: [[0, 100], [3000, 20], [3001, 120], [6000, 120], [6000, 0], [9000, 0], [9100, 80], [12000, 0]].map(([tick, value]) => ({ tick, value })),
    }
    const { show: smooth } = smoothFades(make(jumpy), null, 1)
    expect([2999, 3000, 3001, 5999, 6000, 8999, 9099, 9100].map((t) => level(smooth, t))).toEqual([100, 20, 120, 120, 0, 0, 0, 80])
  })

  it('smooths only the chosen fades, or the part in a selection', () => {
    const other: Fade = { ...play(swell, 4).fades[0], light: 1 }
    const both = make(played, other)
    const one = smoothFades(both, [other], 0.5)
    expect(one.show.fades[0]).toBe(played)
    expect(one.fades).toEqual([one.show.fades[1]])
    expect(one.count).toBe(1)

    const part = smoothFades(both, { from: 3840, to: 5760, lights: [0] }, 0.5).show
    expect(part.fades[1]).toBe(other)
    const outside = (f: Fade) => f.points.filter((p) => p.tick < 3800 || p.tick > 5800)
    expect(outside(part.fades[0])).toEqual(outside(played))
    expect(part.fades[0].points).not.toEqual(played.points)
    expect(smoothFades(both, { from: 90000, to: 99000, lights: [0] }, 0.5).count).toBe(0)
  })

  it('always gives values in order and in range, whatever was played', () => {
    for (let round = 0; round < 150; round++) {
      let tick = 0
      const points = Array.from({ length: 2 + (round % 40) }, () => {
        tick += Math.max(0, Math.round(random() * 200 + 100))
        return { tick, value: Math.round((random() + 1) * 63.5) }
      })
      const [f] = smoothFades(make({ light: 0, points }), null, ((round % 10) + 1) / 10).show.fades
      expect([f.points[0], f.points.at(-1)]).toEqual([points[0], points.at(-1)])
      f.points.forEach((p, i) => {
        expect(Number.isInteger(p.tick) && Number.isInteger(p.value) && p.value >= 0 && p.value <= 127).toBe(true)
        if (i) expect(p.tick).toBeGreaterThanOrEqual(f.points[i - 1].tick)
      })
    }
  })
})

const folder = fileURLToPath(new URL('../../light-show-editor-handoff/reference/midi/', import.meta.url))
const files = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.mid')) : []
describe.skipIf(files.length === 0)('reference shows', () => {
  it.each(files)('barely changes the clean fades in %s', (file) => {
    const { show } = importShow(new Uint8Array(readFileSync(folder + file)), file, DEFAULT_LIGHTS)
    const before = buildLanes(show)
    const after = buildLanes(smoothFades(show, null, 0.3).show)
    let total = 0
    let count = 0
    for (let tick = 0; tick < show.endTick; tick += 97) {
      before.forEach((lane, i) => {
        total += Math.abs(fadeLevel(lane, tick) - fadeLevel(after[i], tick))
        count++
      })
    }
    expect(total / count).toBeLessThan(1)
  })
})
