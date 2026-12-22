import { describe, expect, it } from 'vitest'
import { CLICK_GAP, measureDelay, tapError } from './calibration'
import { clearFades, clearFlashes } from './clear'
import { exportShow } from './exportShow'
import { NO_HISTORY, redo, remember, undo } from './history'
import { importShow } from './importShow'
import { buildLanes, fadeLevel } from './lanes'
import { readProject, writeProject } from './project'
import { addPass, Recorder, thinFade } from './recorder'
import { emptyShow, type Fade, type Flash, type Show } from './show'

const flash = (light: number, start: number, end: number): Flash => ({ light, start, end, velocity: 127, releaseVelocity: 64 })
const fade = (light: number, ...pairs: [number, number][]): Fade => ({
  light,
  points: pairs.map(([tick, value]) => ({ tick, value })),
})
const blank = emptyShow('Test') // 120 BPM, so 15 ms is 28.8 ticks and 250 ms is 480.
const pairs = (f: Fade) => f.points.map((p) => [p.tick, p.value])

describe('recording flashes', () => {
  it('records presses at full brightness, and ends held keys when the pass stops', () => {
    const r = new Recorder(blank)
    r.key(0, true, 100.4)
    r.key(1, true, 200)
    r.key(0, false, 580)
    expect(r.finish(900).flashes).toEqual([flash(0, 100, 580), flash(1, 200, 900)])
  })

  it('puts a flash played just before the first beat on it', () => {
    const held = new Recorder(blank)
    held.key(0, true, -60)
    held.key(0, false, 300)
    expect(held.finish(900).flashes).toEqual([flash(0, 0, 300)])

    const tapped = new Recorder(blank)
    tapped.key(0, true, -200)
    tapped.key(0, false, -50)
    expect(tapped.finish(900).flashes).toEqual([flash(0, 0, 150)])

    const practice = new Recorder(blank)
    practice.key(0, true, -1500)
    practice.key(0, false, -1400)
    expect(practice.finish(900).flashes).toEqual([])
  })

  it('ignores the count-in, except for a flash played just before the start', () => {
    const r = new Recorder(blank, 5000)
    r.key(0, true, 3000)
    r.key(0, false, 3400)
    r.key(1, true, 4900)
    r.key(1, false, 5300)
    r.key(2, true, 4700)
    r.key(2, false, 4900)
    r.slider(3, 20, 4000)
    r.slider(3, 90, 4500)
    r.slider(3, 0, 5600)
    const { flashes, fades } = r.finish(6000)
    expect(flashes).toEqual([flash(1, 5000, 5300), flash(2, 5000, 5200)])
    expect(fades.map(pairs)).toEqual([[[5000, 90], [5600, 0]]])
  })

  it('keeps nothing if stopped during the count-in', () => {
    const r = new Recorder(blank, 5000)
    r.key(0, true, 4990)
    r.slider(1, 90, 4500)
    expect(r.finish(5000)).toEqual({ flashes: [], fades: [], notes: [] })
  })

  it('never overlaps itself', () => {
    const r = new Recorder(blank)
    r.key(0, true, -300)
    r.key(0, false, -10)
    r.key(0, true, 100)
    r.key(0, true, 150) // Already down.
    r.key(0, false, 200)
    expect(r.finish(900).flashes).toEqual([flash(0, 0, 100), flash(0, 100, 200)])
  })

  it('shortens older flashes on the same light', () => {
    const show = { ...blank, flashes: [flash(0, 0, 150), flash(1, 0, 900), flash(0, 200, 250), flash(0, 280, 400)] }
    const pass = { flashes: [flash(0, 100, 300)], fades: [], notes: [] }
    expect(addPass(show, pass).flashes).toEqual([flash(0, 0, 100), flash(1, 0, 900), flash(0, 100, 300), flash(0, 300, 400)])
  })
})

describe('recording fades', () => {
  it('runs from the first movement until the slider returns to 0', () => {
    const r = new Recorder(blank)
    r.slider(2, 0, 50)
    r.slider(2, 10, 100)
    r.slider(2, 60, 200)
    r.slider(2, 0, 300)
    r.slider(2, 5, 1000)
    r.slider(2, 0, 1100)
    const { fades, notes } = r.finish(2000)
    expect(fades.map(pairs)).toEqual([[[100, 10], [200, 60], [300, 0]], [[1000, 5], [1100, 0]]])
    expect(notes).toEqual([])
  })

  it('always ends at 0, and says so if the slider was still up', () => {
    const r = new Recorder(blank)
    r.slider(0, 90, 100)
    const { fades, notes } = r.finish(700)
    expect(pairs(fades[0])).toEqual([[100, 90], [700, 0]])
    expect(notes).toEqual(['Light 1’s slider was still up, so its fade was ended at 0.'])

    const instant = new Recorder(blank)
    instant.slider(0, 90, 100)
    expect(pairs(instant.finish(100).fades[0])).toEqual([[100, 90], [101, 0]])
  })

  it('starts from the slider’s position if it moved during the lead-in', () => {
    const r = new Recorder(blank)
    r.slider(0, 30, -900)
    r.slider(0, 80, -500)
    r.slider(0, 70, 200)
    expect(pairs(r.finish(700).fades[0])).toEqual([[0, 80], [200, 70], [700, 0]])

    const back = new Recorder(blank)
    back.slider(0, 30, -900)
    back.slider(0, 0, -500)
    expect(back.finish(700).fades).toEqual([])
  })

  it('leaves an existing fade unchanged, and stops before running into one', () => {
    const show: Show = { ...blank, fades: [fade(2, [1000, 50], [1500, 0])] }
    const r = new Recorder(show)
    expect(r.slider(2, 40, 500)).toBe(true)
    expect(r.slider(2, 45, 1200)).toBe(false)
    expect(r.slider(1, 45, 1200)).toBe(true)
    r.slider(1, 0, 1300)
    expect(r.slider(2, 20, 1600)).toBe(true)
    r.slider(2, 0, 1700)
    const pass = r.finish(2000)
    expect(pass.notes).toEqual(['Light 3 already has a fade here. Clear it first.'])
    const after = addPass(show, pass)
    expect(after.fades[0]).toBe(show.fades[0])
    expect(after.fades.slice(1).map((f) => [f.light, ...pairs(f)])).toEqual([
      [1, [1200, 45], [1300, 0]],
      [2, [500, 40], [999, 0]],
      [2, [1600, 20], [1700, 0]],
    ])
  })

  it('spaces values out but keeps the raw recording', () => {
    const r = new Recorder(blank)
    for (let i = 1; i <= 100; i++) r.slider(0, i, 1000 + i * 5)
    r.slider(0, 0, 1510)
    const [f] = r.finish(2000).fades
    expect(f.raw).toHaveLength(101)
    const ticks = f.points.map((p) => p.tick)
    ticks.slice(1, -1).forEach((t, i) => expect(t - ticks[i]).toBeGreaterThanOrEqual(28.8))
    expect(f.points.at(-1)).toEqual({ tick: 1510, value: 0 })
    expect(readProject(writeProject({ ...blank, fades: [f] })).fades).toEqual([f])
  })

  it('drops repeated values', () => {
    const { points } = fade(0, [0, 5], [100, 5], [200, 6], [300, 6], [400, 0])
    expect(thinFade(points, 29).map((p) => [p.tick, p.value])).toEqual([[0, 5], [200, 6], [400, 0]])
  })

  it('survives being saved as MIDI', () => {
    const r = new Recorder(blank)
    r.key(0, true, 0)
    r.key(0, false, 400)
    r.slider(3, 60, 1000)
    const show = addPass(blank, r.finish(2000))
    const opened = importShow(exportShow(show), 'Test', show.lights).show
    expect(opened.flashes).toEqual(show.flashes)
    expect(opened.fades.map(pairs)).toEqual(show.fades.map(pairs))
    expect(opened.endTick).toBe(2000)
  })
})

describe('clearing', () => {
  const show: Show = {
    ...blank,
    flashes: [flash(0, 0, 100), flash(0, 100, 200), flash(1, 100, 200)],
    fades: [fade(0, [100, 20], [200, 60], [300, 40], [400, 0]), fade(1, [200, 63])],
  }
  const cleared = (from: number, to: number, lights: number[]) =>
    clearFades(show, { from, to, lights }).fades.map((f) => [f.light, ...pairs(f)])

  it('cuts fades at the edges of the range', () => {
    expect(cleared(150, 250, [0])).toEqual([
      [0, [100, 20], [150, 0]],
      [0, [250, 60], [300, 40], [400, 0]],
      [1, [200, 63]],
    ])
    expect(cleared(0, 1000, [0])).toEqual([[1, [200, 63]]])
    expect(cleared(500, 600, [0])).toEqual(show.fades.map((f) => [f.light, ...pairs(f)]))
  })
  it('turns off a light that an earlier fade left on', () => {
    expect(cleared(500, 600, [1])[1]).toEqual([1, [200, 63], [500, 0]])
    const lane = buildLanes(clearFades(show, { from: 500, to: 600, lights: [1] }))[1]
    expect([fadeLevel(lane, 499), fadeLevel(lane, 550), fadeLevel(lane, 900)]).toEqual([63, 0, 0])
  })
  it('removes flashes in the range', () => {
    expect(clearFlashes(show, { from: 90, to: 160, lights: [0] }).flashes).toEqual([flash(0, 0, 100), flash(1, 100, 200)])
  })
})

it('undoes and redoes a whole pass without touching the line-up', () => {
  const after = { ...addPass(blank, { flashes: [flash(0, 0, 100), flash(1, 0, 100)], fades: [], notes: [] }), mp3Offset: 0.9 }
  const undone = undo(remember(NO_HISTORY, blank, 'recording pass'), after)!
  expect(undone.show).toEqual({ ...blank, mp3Offset: 0.9 })
  expect(redo(undone.history, undone.show)!.show).toEqual(after)
  expect(undo(NO_HISTORY, blank)).toBeNull()
})

describe('timing correction', () => {
  it('measures taps against the closest click, allowing long delays', () => {
    expect(tapError(10 + CLICK_GAP * 3 - 0.02, 10)).toBeCloseTo(-0.02)
    expect(tapError(10 + CLICK_GAP * 3 + 0.4, 10)).toBeCloseTo(0.4)
  })
  it('ignores the warm-up and stray taps, and refuses uneven ones', () => {
    expect(measureDelay([0.3, 0.2, 0.1, 0.04, 0.05, 0.045, 0.3, 0.05, 0.04])).toBe(0.048)
    expect(measureDelay([0, 0, 0, 0.1, -0.1, 0.3, 0, 0.2, -0.15])).toBeNull()
    expect(measureDelay([0.04, 0.04])).toBeNull()
  })
})
