import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { addFlash, deleteItems, moveItems, NOTHING, replaceFade, resizeFlash, roomFor, setBrightness } from './edit'
import { importShow } from './importShow'
import { addHandle, handlesOf, moveHandle, ramp, stretchFade } from './shape'
import { DEFAULT_LIGHTS, emptyShow, type Fade, type Flash, type Show } from './show'

const flash = (light: number, start: number, end: number): Flash => ({ light, start, end, velocity: 127, releaseVelocity: 64 })
const fade = (light: number, ...pairs: [number, number][]): Fade => ({ light, points: pairs.map(([tick, value]) => ({ tick, value })) })
const make = (flashes: Flash[], fades: Fade[] = []): Show => ({ ...emptyShow('Test'), flashes, fades })
const times = (s: Show) => s.flashes.map((f) => [f.light, f.start, f.end])
const only = (...flashes: Flash[]) => ({ ...NOTHING, flashes })
const corners = (f: Fade) => handlesOf(f).map((h) => [h.tick, h.value])
const anywhere = { from: 0, to: Infinity }
const SPACING = 30

describe('editing flashes', () => {
  const show = make([flash(0, 0, 100), flash(0, 200, 300), flash(1, 200, 300)])

  it('moves them together, staying inside the show', () => {
    const items = only(show.flashes[1], show.flashes[2])
    const moved = moveItems(show, items, 50, 1)
    expect(times(moved.show)).toEqual([[0, 0, 100], [1, 250, 350], [2, 250, 350]])
    expect(moved.items.flashes.every((f) => moved.show.flashes.includes(f))).toBe(true)
    expect(times(moveItems(show, items, -900, -5).show)).toEqual([[0, 0, 100], [1, 0, 100]])
    expect(times(moveItems(show, items, 0, 9).show)).toEqual([[0, 0, 100], [6, 200, 300], [7, 200, 300]])
  })
  it('shortens a flash that another lands on', () => {
    expect(times(moveItems(show, only(show.flashes[1]), -150, 0).show)).toEqual([[0, 0, 50], [0, 50, 150], [1, 200, 300]])
  })
  it('resizes up to the neighbours, and never to nothing', () => {
    const f = show.flashes[1]
    expect(times(resizeFlash(show, f, 'start', 20, 10).show)[1]).toEqual([0, 100, 300])
    expect(times(resizeFlash(show, f, 'start', 900, 10).show)[1]).toEqual([1, 200, 300])
    expect(resizeFlash(show, f, 'start', 900, 10).items.flashes[0]).toMatchObject({ start: 290, end: 300 })
    expect(resizeFlash(show, f, 'end', 0, 10).items.flashes[0]).toMatchObject({ start: 200, end: 210 })
    expect(resizeFlash(show, show.flashes[0], 'end', 900, 10).items.flashes[0].end).toBe(200)
  })
  it('adds one in the free space', () => {
    expect(addFlash(show, 2, 700, 480)!.items.flashes).toEqual([flash(2, 480, 960)])
    expect(addFlash(show, 0, 150, 480)!.items.flashes).toEqual([flash(0, 100, 200)])
    expect(addFlash(show, 0, 250, 480)).toBeNull()
    expect(addFlash(show, 0, -50, 480)).toBeNull()
  })
  it('changes brightness and deletes', () => {
    const { show: dim, items } = setBrightness(show, [show.flashes[0]], 0)
    expect(dim.flashes.map((f) => f.velocity)).toEqual([1, 127, 127])
    expect(deleteItems(dim, items).flashes).toEqual(show.flashes.slice(1))
  })
})

describe('editing fades', () => {
  const saw = fade(0, [0, 127], [480, 60], [960, 0], [960, 127], [1920, 0])

  it('moves with its raw recording, but not onto another fade', () => {
    const a = { ...fade(0, [100, 50], [200, 0]), raw: [{ tick: 100, value: 50 }] }
    const show = make([], [a, fade(0, [500, 9], [600, 0])])
    const pick = { flashes: [], fades: [a] }
    const next = moveItems(show, pick, 300, 0)
    expect(next.problem).toBeUndefined()
    expect(next.items.fades[0]).toEqual({ ...fade(0, [400, 50], [500, 0]), raw: [{ tick: 400, value: 50 }] })
    expect(moveItems(show, pick, 350, 0).problem).toBe('Light 1 already has a fade there.')
    expect(moveItems(show, pick, 350, 1).problem).toBeUndefined()
    expect(roomFor(show, a)).toEqual({ from: 0, to: 500 })
    expect(roomFor(show, show.fades[1])).toEqual({ from: 200, to: Infinity })
  })

  it('finds corners in slopes, jumps and steps', () => {
    const slope = { light: 0, points: [{ tick: 0, value: 0 }, ...ramp({ tick: 0, value: 0 }, { tick: 3000, value: 100 }, SPACING), { tick: 3000, value: 100 }, ...ramp({ tick: 3000, value: 100 }, { tick: 4000, value: 0 }, SPACING), { tick: 4000, value: 0 }] }
    expect(slope.points.length).toBeGreaterThan(80)
    expect(corners(slope)).toEqual([[0, 0], [3000, 100], [4000, 0]])
    expect(corners(saw).filter(([t]) => t === 960)).toEqual([[960, 60], [960, 0], [960, 127]])
    const steps = fade(0, [0, 40], [1000, 90], [2000, 0])
    expect(corners(steps)).toEqual([[0, 40], [1000, 40], [1000, 90], [2000, 90], [2000, 0]])
  })

  it('redraws only the lines beside the moved handle', () => {
    const f = fade(0, [0, 10], [1000, 11], [2000, 12], [2030, 100], [3000, 99], [3030, 0])
    const handles = handlesOf(f)
    const n = handles.findIndex((h) => h.tick === 2030)
    const { fade: next, handles: after } = moveHandle(f, handles, n, { tick: 2500, value: 60 }, anywhere, SPACING)
    expect(next.points.slice(0, 3)).toEqual(f.points.slice(0, 3))
    expect(next.points.slice(-2)).toEqual(f.points.slice(-2))
    expect(next.points).toContainEqual({ tick: 2500, value: 60 })
    expect(after[n]).toMatchObject({ tick: 2500, value: 60 })
  })

  it('adds a handle on a line', () => {
    const f = fade(0, [0, 100], [2000, 100], [2001, 0])
    const { handles, at } = addHandle(f, handlesOf(f), 1000)
    const bent = moveHandle(f, handles, at, { tick: 1000, value: 20 }, anywhere, SPACING).fade
    expect(corners(bent)).toEqual([[0, 100], [1000, 20], [2000, 100], [2001, 0]])
  })

  it('stays in order and in range whatever is dragged', () => {
    let seed = 3
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    let f = saw
    for (let i = 0; i < 400; i++) {
      let handles = handlesOf(f)
      let n = random(handles.length)
      if (i % 3 === 0 && handles.length > 1) {
        const added = addHandle(f, handles, random(f.points.at(-1)!.tick + 1))
        handles = added.handles
        n = added.at
      }
      f = moveHandle(f, handles, n, { tick: random(5000) - 500, value: random(200) - 30 }, { from: 0, to: 4000 }, SPACING).fade
      f.points.forEach((p, k) => {
        expect(p.value >= 0 && p.value <= 127 && Number.isInteger(p.value) && Number.isInteger(p.tick)).toBe(true)
        expect(p.tick).toBeGreaterThanOrEqual(k ? f.points[k - 1].tick : 0)
      })
      expect(f.points.at(-1)!.tick).toBeLessThanOrEqual(4000)
    }
  })

  describe('stretching', () => {
    const a = { tick: 1000, value: 0 }
    const peak = { tick: 2000, value: 120 }
    const b = { tick: 3000, value: 0 }
    const swell: Fade = { light: 0, points: [a, ...ramp(a, peak, SPACING), peak, ...ramp(peak, b, SPACING), b] }

    it('keeps the shape, from either end', () => {
      expect(corners(stretchFade(swell, 'end', 5000, anywhere, SPACING))).toEqual([[1000, 0], [3000, 120], [5000, 0]])
      expect(corners(stretchFade(swell, 'start', 0, anywhere, SPACING))).toEqual([[0, 0], [1500, 120], [3000, 0]])
      expect(corners(stretchFade(swell, 'end', 2000, anywhere, SPACING)).map(([t]) => t)).toEqual([1000, expect.closeTo(1500, -2), 2000])
    })
    it('stays smooth however far it stretches', () => {
      const long = stretchFade(swell, 'end', 41000, anywhere, SPACING).points
      long.slice(1).forEach((p, i) => expect(Math.abs(p.value - long[i].value)).toBeLessThanOrEqual(1))
    })
    it('keeps steps sharp', () => {
      const steps = fade(0, [0, 40], [1000, 90], [1000, 0], [1500, 127], [2000, 0])
      expect(stretchFade(steps, 'end', 8000, anywhere, SPACING)).toEqual(fade(0, [0, 40], [4000, 90], [4000, 0], [6000, 127], [8000, 0]))
    })
    it('stops at its neighbours and never disappears', () => {
      const room = { from: 800, to: 3300 }
      expect(stretchFade(swell, 'end', 9000, room, SPACING).points.at(-1)).toEqual({ tick: 3300, value: 0 })
      expect(stretchFade(swell, 'start', 0, room, SPACING).points[0]).toEqual({ tick: 800, value: 0 })
      const tiny = stretchFade(swell, 'end', 0, room, SPACING).points
      expect([tiny[0].tick, tiny.at(-1)!.tick, tiny.at(-1)!.value]).toEqual([1000, 1060, 0])
      expect(stretchFade(fade(0, [5, 60]), 'end', 900, room, SPACING)).toEqual(fade(0, [5, 60]))
    })
    it('stretches the raw recording too', () => {
      const recorded = { ...fade(0, [0, 50], [100, 0]), raw: [{ tick: 0, value: 50 }, { tick: 50, value: 20 }, { tick: 100, value: 0 }] }
      expect(stretchFade(recorded, 'end', 200, anywhere, SPACING).raw!.map((p) => p.tick)).toEqual([0, 100, 200])
    })
  })

  it('replaces a fade in the show', () => {
    const show = make([], [saw])
    const longer = fade(0, [0, 5], [9000, 0])
    expect(replaceFade(show, saw, longer).show).toMatchObject({ fades: [longer], endTick: 9000 })
  })
})

const folder = fileURLToPath(new URL('../../light-show-editor-handoff/reference/midi/', import.meta.url))
const files = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.mid')) : []
describe.skipIf(files.length === 0)('reference shows', () => {
  it.each(files)('describes the fades in %s with few handles', (file) => {
    const { show } = importShow(new Uint8Array(readFileSync(folder + file)), file, DEFAULT_LIGHTS)
    const points = show.fades.reduce((n, f) => n + f.points.length, 0)
    const handles = show.fades.reduce((n, f) => n + handlesOf(f).length, 0)
    expect(handles).toBeLessThan(points / 6)
  })
})
