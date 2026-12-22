import { describe, expect, it } from 'vitest'
import { exportShow } from './exportShow'
import { importShow } from './importShow'
import { checkLights, fillLights } from './lightSettings'
import { readProject, writeProject } from './project'
import { DEFAULT_LIGHTS, emptyShow, type LightSettings, type Show } from './show'
import { copyToSecondHalf, usesFirstHalf } from './spread'

const old = (n: number, note: number, cc: number, spots = [n, n + 4]): LightSettings => ({
  name: `Old ${n}`,
  stageSpots: spots,
  out: { channel: 1, note, cc },
  in: { note: 47 + n, cc: 19 + n },
})
const four = [old(1, 60, 16), old(2, 62, 17), old(3, 64, 18), old(4, 65, 19)]
const show: Show = {
  ...emptyShow('Old', four),
  flashes: [
    { light: 0, start: 0, end: 480, velocity: 127, releaseVelocity: 64 },
    { light: 3, start: 960, end: 1440, velocity: 90, releaseVelocity: null },
  ],
  fades: [{ light: 1, points: [{ tick: 0, value: 100 }, { tick: 960, value: 0 }] }],
  endTick: 1920,
}

describe('eight lights', () => {
  it('gives each light its own spot and numbers', () => {
    expect(DEFAULT_LIGHTS.map((l) => l.stageSpots)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n]))
    expect(checkLights(DEFAULT_LIGHTS)).toEqual([])
  })

  it('adds lights 5 to 8 to older settings, keeping the first four', () => {
    const lights = fillLights(four)
    expect(lights).toHaveLength(8)
    expect(lights.slice(0, 4)).toEqual(four.map((l, i) => ({ ...l, stageSpots: [i + 1] })))
    expect(lights.slice(4).map((l) => l.stageSpots)).toEqual([[5], [6], [7], [8]])
    expect(checkLights(lights)).toEqual([])
    expect(fillLights(lights)).toBe(lights)
  })

  it('steers clear of numbers and spots that are already taken', () => {
    const custom = [old(1, 67, 20, [1, 8]), old(2, 69, 119, [2, 7]), old(3, 71, 21, [3, 4, 5]), old(4, 127, 22, [])]
    const lights = fillLights(custom.map((l) => ({ ...l, out: { ...l.out, channel: 3 } })))
    expect(checkLights(lights)).toEqual([])
    expect(lights.every((l) => l.out.channel === 3)).toBe(true)
    // The copy of light 1 goes where light 1 also used to be.
    expect(lights[4].stageSpots).toEqual([8])
    expect(lights[5].stageSpots).toEqual([7])
  })

  it('opens an older project', () => {
    const opened = readProject(writeProject(show))
    expect(opened.lights).toEqual(fillLights(four))
    expect([opened.flashes, opened.fades]).toEqual([show.flashes, show.fades])
  })

  it('copies the first half to the second, and saves all eight', () => {
    const opened = readProject(writeProject(show))
    expect(usesFirstHalf(opened)).toBe(true)
    const copied = copyToSecondHalf(opened)
    expect(usesFirstHalf(copied)).toBe(false)
    const again = importShow(exportShow(copied), 'Old', copied.lights).show
    const on = (light: number) => [
      again.flashes.filter((f) => f.light === light).map((f) => [f.start, f.end, f.velocity]),
      again.fades.filter((f) => f.light === light).map((f) => f.points),
    ]
    for (const light of [0, 1, 2, 3]) expect(on(light + 4)).toEqual(on(light))
    expect(again.flashes).toHaveLength(4)
    expect(again.fades).toHaveLength(2)
  })

  it('has nothing to copy in an empty show', () => expect(usesFirstHalf(emptyShow('New'))).toBe(false))
})
