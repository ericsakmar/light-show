import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { importShow } from './importShow'
import { buildLanes, fadeLevel, lightLevel } from './lanes'
import { parseMidi } from './midiFile'
import { bpmToUs, DEFAULT_LIGHTS, usToBpm, type Show } from './show'

const vlq = (n: number) => {
  const out = [n & 127]
  while ((n >>= 7)) out.unshift((n & 127) | 128)
  return out
}
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const chunk = (id: string, body: number[]) => [...Buffer.from(id), ...u32(body.length), ...body]

/** Builds a MIDI file from [ticks since the last event, ...bytes] rows. */
function midi(tracks: number[][][], ppq = 960) {
  return new Uint8Array([
    ...chunk('MThd', [0, 1, 0, tracks.length, ppq >> 8, ppq & 255]),
    ...tracks.flatMap((rows) =>
      chunk('MTrk', [...rows.flatMap(([d, ...b]) => [...vlq(d), ...b]), 0, 0xff, 0x2f, 0]),
    ),
  ])
}
const tempo = (us: number) => [0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255]
const load = (data: Uint8Array) => importShow(data, 'Test', DEFAULT_LIGHTS)

describe('importShow', () => {
  it('reads tempo, flashes and fades', () => {
    const { show } = load(
      midi([
        [tempo(480_000)],
        [
          [0, 0x90, 60, 127],
          [480, 0x80, 60, 40],
          [480, 0xb0, 17, 10],
          [30, 0xb0, 17, 0],
        ],
      ]),
    )
    expect(usToBpm(show.tempoUs)).toBe(125)
    expect(show.flashes).toEqual([{ light: 0, start: 0, end: 480, velocity: 127, releaseVelocity: 40 }])
    expect(show.fades).toEqual([{ light: 1, points: [{ tick: 960, value: 10 }, { tick: 990, value: 0 }] }])
    expect(show.endTick).toBe(990)
  })

  it('understands running status and velocity-0 note offs', () => {
    const { show } = load(midi([[tempo(500_000)], [[0, 0x90, 62, 100], [240, 62, 0]]]))
    expect(show.flashes).toEqual([{ light: 1, start: 0, end: 240, velocity: 100, releaseVelocity: null }])
  })

  it('rescales files that use a different resolution', () => {
    const { show } = load(midi([[[0, 0x90, 60, 127], [480, 0x80, 60, 0]]], 480))
    expect(show.flashes[0]).toMatchObject({ start: 0, end: 960 })
  })

  it('keeps notes that match no light, and notes that never end', () => {
    const { show, unmatchedNotes } = load(
      midi([[[0, 0x90, 40, 127], [10, 0x80, 40, 0], [0, 0x91, 60, 127], [0, 0x90, 60, 90]]]),
    )
    expect(show.flashes).toEqual([])
    expect(unmatchedNotes).toBe(2) // Note 40, and note 60 on a channel no light uses.
    expect(show.other).toHaveLength(4)
  })

  it('refuses tempo changes and files that are not MIDI', () => {
    expect(() => load(midi([[tempo(500_000), [960, ...tempo(400_000).slice(1)]]]))).toThrow(/tempo/)
    expect(() => load(new Uint8Array(20))).toThrow(/isn’t a MIDI file/)
    expect(() => load(midi([[[0, 0x90, 60, 127]]]).slice(0, 26))).toThrow(/cut short/)
  })

  it('separates fades where the light rests or a flash takes over', () => {
    const { show } = load(
      midi([
        [
          [0, 0xb0, 16, 127],
          [30, 0xb0, 16, 0],
          [0, 0xb0, 16, 127],
          [30, 0xb0, 16, 0],
          [2000, 0xb0, 16, 50],
          [30, 0xb0, 16, 63],
          [100, 0x90, 60, 127],
          [100, 0x80, 60, 0],
          [100, 0xb0, 16, 5],
        ],
      ]),
    )
    expect(show.fades.map((f) => f.points.map((p) => p.value))).toEqual([[127, 0, 127, 0], [50, 63], [5]])
  })
})

describe('light level', () => {
  const { show } = load(
    midi([
      [
        [0, 0xb0, 16, 0],
        [0, 0xb0, 16, 100],
        [100, 0xb0, 16, 63],
        [100, 0x90, 60, 127],
        [100, 0x80, 60, 0],
      ],
    ]),
  )
  const [lane] = buildLanes(show)

  it('uses the last fade value on a tick, and holds it', () => {
    expect(fadeLevel(lane, 0)).toBe(100)
    expect(fadeLevel(lane, 99)).toBe(100)
    expect(lightLevel(lane, 5000)).toBe(63)
  })
  it('shows the brighter of a flash and a fade', () => {
    expect(lightLevel(lane, 199)).toBe(63)
    expect(lightLevel(lane, 200)).toBe(127)
    expect(lightLevel(lane, 300)).toBe(63)
  })
})

it('keeps decimal tempos', () => {
  for (const bpm of [60, 97.35, 120, 124.5, 173.2]) expect(usToBpm(bpmToUs(bpm))).toBeCloseTo(bpm, 2)
})

// The band's own shows are private, so this only runs where the folder exists.
const folder = fileURLToPath(new URL('../../light-show-editor-handoff/reference/midi/', import.meta.url))
const files = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.mid')) : []

describe.skipIf(files.length === 0)('reference shows', () => {
  it.each(files)('imports every event of %s', (file) => {
    const data = new Uint8Array(readFileSync(folder + file))
    const { show, unmatchedNotes } = load(data)
    const raw = parseMidi(data).tracks.flatMap((t) => t.events)
    expect(unmatchedNotes).toBe(0)
    expect(eventsOf(show)).toEqual(raw.map((e) => `${e.tick}:${e.bytes}`).sort())

    // Fade values must also stay in order, since several can share a tick.
    show.lights.forEach((l, i) => {
      const expected = raw.filter((e) => e.bytes[0] === 0xb0 && e.bytes[1] === l.out.cc)
      const lane = buildLanes(show)[i]
      expect(lane.fadeTicks).toEqual(expected.map((e) => e.tick))
      expect(lane.fadeValues).toEqual(expected.map((e) => e.bytes[2]))
    })
  })
})

function eventsOf(show: Show) {
  const us = show.tempoUs
  const out = (light: number) => show.lights[light].out
  return [
    `0:${tempo(us).slice(1)}`,
    ...show.other.map((e) => `${e.tick}:${e.bytes}`),
    ...show.flashes.flatMap((f) => {
      const { channel, note } = out(f.light)
      const off = f.releaseVelocity === null ? [0x8f + channel, note, 0] : [0x7f + channel, note, f.releaseVelocity]
      return [`${f.start}:${[0x8f + channel, note, f.velocity]}`, `${f.end}:${off}`]
    }),
    ...show.fades.flatMap((f) =>
      f.points.map((p) => `${p.tick}:${[0xaf + out(f.light).channel, out(f.light).cc, p.value]}`),
    ),
  ].sort()
}
