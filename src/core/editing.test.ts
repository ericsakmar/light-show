import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { copy, isEmpty, paste } from './clip'
import { exportShow } from './exportShow'
import { importShow } from './importShow'
import { buildLanes, lightLevel } from './lanes'
import { quantize } from './quantize'
import { DEFAULT_LIGHTS, emptyShow, type Fade, type Flash, type Show } from './show'

const flash = (light: number, start: number, end: number): Flash => ({ light, start, end, velocity: 127, releaseVelocity: 64 })
const fade = (light: number, ...pairs: [number, number][]): Fade => ({ light, points: pairs.map(([tick, value]) => ({ tick, value })) })
const withFlashes = (...flashes: Flash[]): Show => ({ ...emptyShow('Test'), flashes })
const times = (s: Show) => s.flashes.map((f) => [f.light, f.start, f.end])
const full = { gridTicks: 480, strength: 1, ends: true }

function expectTidy(show: Show) {
  for (const lane of buildLanes(show)) {
    lane.flashes.forEach((f, i) => {
      expect(f.end).toBeGreaterThan(f.start)
      if (i) expect(f.start).toBeGreaterThanOrEqual(lane.flashes[i - 1].end)
    })
  }
}

describe('quantize', () => {
  it('snaps starts and ends', () => {
    expect(times(quantize(withFlashes(flash(0, 20, 450), flash(0, 940, 1500)), null, full).show)).toEqual([
      [0, 0, 480],
      [0, 960, 1440],
    ])
  })
  it('can snap only starts, keeping each length', () => {
    const { show } = quantize(withFlashes(flash(0, 500, 600)), null, { ...full, ends: false })
    expect(times(show)).toEqual([[0, 480, 580]])
  })
  it('moves part of the way at lower strength', () => {
    const { show } = quantize(withFlashes(flash(0, 500, 1000)), null, { ...full, strength: 0.5 })
    expect(times(show)).toEqual([[0, 490, 980]])
    const same = withFlashes(flash(0, 500, 510))
    expect(times(quantize(same, null, { ...full, strength: 0 }).show)).toEqual(times(same))
  })
  it('gives very short flashes one grid step, and merges ones that land together', () => {
    const { show, count, merged } = quantize(withFlashes(flash(0, 470, 490), flash(0, 500, 560), flash(1, 5, 9)), null, full)
    expect(times(show)).toEqual([[1, 0, 480], [0, 480, 960]])
    expect([count, merged]).toEqual([3, 1])
  })
  it('only moves selected flashes', () => {
    const { show, count } = quantize(withFlashes(flash(0, 20, 450), flash(0, 940, 1500), flash(1, 940, 1500)), { from: 960, to: 1920, lights: [0] }, full)
    expect(times(show)).toEqual([[0, 20, 450], [1, 940, 1500], [0, 960, 1440]])
    expect(count).toBe(1)
  })
  it('works with triplets', () => {
    expect(times(quantize(withFlashes(flash(0, 330, 650)), null, { ...full, gridTicks: 320 }).show)).toEqual([[0, 320, 640]])
  })
  it('never makes empty or overlapping flashes', () => {
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let round = 0; round < 200; round++) {
      let at = 0
      const flashes = Array.from({ length: 30 }, () => {
        const start = at + random(400)
        at = start + 1 + random(500)
        return flash(random(2), start, at)
      })
      const selection = round % 2 ? { from: 2000, to: 6000, lights: [0, 1] } : null
      expectTidy(quantize(withFlashes(...flashes), selection, { gridTicks: [240, 320, 480][round % 3], strength: random(101) / 100, ends: round % 4 > 1 }).show)
    }
  })
})

describe('copy, paste and repeat', () => {
  const show: Show = {
    ...withFlashes(flash(0, 0, 400), flash(0, 940, 1300), flash(1, 1000, 1300), flash(0, 1900, 2300)),
    fades: [fade(2, [900, 100], [1200, 50], [2100, 0])],
  }
  const range = { from: 960, to: 1920, lights: [0, 2] }

  it('copies flashes and the part of a fade inside the range', () => {
    const clip = copy(show, range)
    expect(clip.flashes.map((f) => [f.light, f.start, f.end])).toEqual([[0, -20, 340]])
    expect(clip.fades).toEqual([fade(2, [0, 100], [240, 50], [960, 0])])
    expect(isEmpty(copy(show, { ...range, lights: [3] }))).toBe(true)
  })

  it('replaces what was there on those lights, and nothing else', () => {
    const result = paste(show, copy(show, range), 1920)
    expect(times(result.show)).toEqual([[0, 0, 400], [0, 940, 1300], [1, 1000, 1300], [0, 1900, 2260]])
    expect(result.show.fades).toEqual([fade(2, [900, 100], [1200, 50], [1920, 0]), fade(2, [1920, 100], [2160, 50], [2880, 0])])
    expect(result.selection).toEqual({ from: 1920, to: 2880, lights: [0, 2] })
  })

  it('looks the same each time it repeats, and in the saved file', () => {
    let result = paste(show, copy(show, range), 1920)
    result = paste(result.show, copy(result.show, result.selection), 2880)
    expectTidy(result.show)
    const saved = importShow(exportShow(result.show), 'Test', show.lights).show
    for (const s of [result.show, saved]) {
      const lanes = buildLanes(s)
      for (const light of range.lights) {
        for (let t = 0; t < 900; t += 7) {
          expect(lightLevel(lanes[light], 2880 + t)).toBe(lightLevel(lanes[light], 1920 + t))
        }
      }
    }
    expect(result.show.endTick).toBe(3840)
  })

  it('doesn’t start before the show does', () => {
    expect(times(paste(show, copy(show, range), 0).show)[0]).toEqual([0, 0, 340])
  })
})

const folder = fileURLToPath(new URL('../../light-show-editor-handoff/reference/midi/', import.meta.url))
const files = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.mid')) : []

describe.skipIf(files.length === 0)('reference shows', () => {
  it.each(files)('quantizes %s cleanly', (file) => {
    const { show } = importShow(new Uint8Array(readFileSync(folder + file)), file, DEFAULT_LIGHTS)
    const result = quantize(show, null, { gridTicks: 240, strength: 1, ends: true })
    expectTidy(result.show)
    expect(result.show.flashes.every((f) => f.start % 240 === 0)).toBe(true)
    expect(result.show.fades).toBe(show.fades)
    // Only the 3-tick leftovers in one of the files should land on top of another flash.
    const real = { ...show, flashes: show.flashes.filter((f) => f.end - f.start > 3) }
    expect(quantize(real, null, { gridTicks: 240, strength: 1, ends: true }).merged).toBe(0)
  })
})
