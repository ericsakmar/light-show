import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { exportShow } from './exportShow'
import { importShow } from './importShow'
import { checkLights, countClashes } from './lightSettings'
import { parseMidi } from './midiFile'
import { readMessage } from './midiMessage'
import { readProject, writeProject } from './project'
import { DEFAULT_LIGHTS, emptyShow, renameShow, type LightSettings, type Show } from './show'
import { TapTempo } from './tapTempo'

const show: Show = {
  ...emptyShow('Test show'),
  flashes: [
    { light: 0, start: 0, end: 480, velocity: 127, releaseVelocity: 40 },
    { light: 0, start: 480, end: 960, velocity: 100, releaseVelocity: null },
    { light: 3, start: 70_000, end: 70_000, velocity: 127, releaseVelocity: 0 },
  ],
  fades: [
    { light: 1, points: [{ tick: 960, value: 0 }, { tick: 960, value: 127 }, { tick: 990, value: 0 }] },
  ],
  other: [...emptyShow('Test show').other, { tick: 5, track: 1, bytes: [0xd0, 12] }],
  endTick: 80_000,
}
const reopen = (s: Show, lights = s.lights) => importShow(exportShow(s), s.name, lights).show
const swapOut = (light: LightSettings, out: Partial<LightSettings['out']>) => ({ ...light, out: { ...light.out, ...out } })

describe('saving MIDI', () => {
  it('matches the format of the original files', () => {
    const bytes = exportShow(emptyShow('Hi'))
    expect([...bytes]).toEqual([
      ...Buffer.from('MThd'), 0, 0, 0, 6, 0, 1, 0, 2, 3, 0xc0,
      ...Buffer.from('MTrk'), 0, 0, 0, 25, 0, 0xff, 3, 2, 72, 105, 0, 0xff, 0x58, 4, 4, 2, 24, 8,
      0, 0xff, 0x51, 3, 7, 0xa1, 0x20, 0, 0xff, 0x2f, 0,
      ...Buffer.from('MTrk'), 0, 0, 0, 10, 0, 0xff, 3, 2, 72, 105, 0, 0xff, 0x2f, 0,
    ])
  })

  it('opens again as the same show', () => {
    expect(reopen(show)).toEqual(show)
  })

  it('changes only the numbers when a light’s output changes', () => {
    const lights = show.lights.map((l, i) => (i === 0 ? swapOut(l, { channel: 3, note: 36 }) : i === 1 ? swapOut(l, { cc: 70 }) : l))
    const before = parseMidi(exportShow(show)).tracks[1].events
    const after = parseMidi(exportShow({ ...show, lights })).tracks[1].events
    const expected = before.map(({ tick, bytes: [status, number, ...rest] }) => {
      if (status >> 4 !== 0xd && status < 0xb0 && number === 60) return { tick, bytes: [status + 2, 36, ...rest] }
      if (status === 0xb0 && number === 17) return { tick, bytes: [status, 70, ...rest] }
      return { tick, bytes: [status, number, ...rest] }
    })
    expect(after).toEqual(expected)
  })

  it('ignores the mp3 line-up', () => {
    expect(exportShow({ ...show, mp3Offset: 0.8, mp3Name: 'song.mp3' })).toEqual(exportShow(show))
  })

  it('renames both tracks and nothing else', () => {
    const renamed = reopen(renameShow(show, 'Señor'))
    const isName = (e: { bytes: number[] }) => e.bytes[0] === 0xff && e.bytes[1] === 3
    const withoutNames = (s: Show) => ({ ...s, name: '', other: s.other.filter((e) => !isName(e)) })
    expect(withoutNames(renamed)).toEqual(withoutNames(show))
    const names = renamed.other.filter(isName)
    expect(names.map((e) => [e.track, new TextDecoder().decode(new Uint8Array(e.bytes.slice(3)))])).toEqual([[0, 'Señor'], [1, 'Señor']])
  })
})

describe('project files', () => {
  it('open again as the same show', () => {
    const full = { ...show, mp3Name: 'song.mp3', mp3Offset: 0.812 }
    expect(readProject(writeProject(full))).toEqual(full)
  })
  it('are refused when they are something else, newer or damaged', () => {
    expect(() => readProject('{')).toThrow(/isn’t a light show project/)
    expect(() => readProject('null')).toThrow(/isn’t a light show project/)
    const edit = (change: (f: any) => void) => {
      const file = JSON.parse(writeProject(show))
      change(file)
      return () => readProject(JSON.stringify(file))
    }
    expect(edit((f) => (f.version = 99))).toThrow(/newer/)
    expect(edit((f) => (f.show.flashes[0].light = 9))).toThrow(/damaged/)
    expect(edit((f) => delete f.show.lights)).toThrow(/damaged/)
    expect(edit((f) => (f.show.fades[0].points[1] = [3, 10]))).toThrow(/damaged/)
  })
})

describe('light settings', () => {
  const change = (i: number, out: Partial<LightSettings['out']>) =>
    DEFAULT_LIGHTS.map((l, n) => (n === i ? swapOut(l, out) : l))
  it('accepts the defaults, and shared numbers on different channels', () => {
    expect(checkLights(DEFAULT_LIGHTS)).toEqual([])
    expect(checkLights(change(1, { note: 60, cc: 16, channel: 2 }))).toEqual([])
  })
  it('rejects lights that share a number, and numbers out of range', () => {
    expect(checkLights(change(1, { note: 60 }))).toEqual(['Light 1 and Light 2 both use note 60 on channel 1.'])
    expect(checkLights(change(1, { cc: 16 }))).toEqual(['Light 1 and Light 2 both use CC 16 on channel 1.'])
    expect(checkLights(change(0, { channel: 0 }))).toHaveLength(1)
    expect(checkLights(change(0, { note: NaN }))).toHaveLength(1)
    expect(checkLights(change(0, { cc: 123 }))).toHaveLength(1)
  })
  it('notices leftover events that would collide', () => {
    const extra: Show = { ...show, other: [{ tick: 0, track: 1, bytes: [0x90, 72, 127] }] }
    expect(countClashes(extra, extra.lights)).toBe(0)
    expect(countClashes(extra, change(0, { note: 72 }))).toBe(1)
  })
})

it('reads controller messages', () => {
  expect(readMessage([0x90, 48, 90])).toEqual({ kind: 'key', channel: 1, number: 48, value: 90, down: true })
  expect(readMessage([0x91, 48, 0])).toMatchObject({ kind: 'key', channel: 2, down: false })
  expect(readMessage([0xb0, 20, 64])).toEqual({ kind: 'slider', channel: 1, number: 20, value: 64 })
  expect(readMessage([0xe0, 0, 64])).toEqual({ kind: 'other', name: 'Pitch bend on channel 1' })
  expect(readMessage([0xf8])).toBeNull()
})

it('works out a tempo from taps, starting over after a pause', () => {
  const tapper = new TapTempo()
  expect([0, 500, 1000, 1500, 2010].map((t) => tapper.tap(t))).toEqual([null, null, null, 120, 119.4])
  expect([9000, 10000, 11000, 12000].map((t) => tapper.tap(t))).toEqual([null, null, null, 60])
})

const folder = fileURLToPath(new URL('../../light-show-editor-handoff/reference/midi/', import.meta.url))
const files = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith('.mid')) : []

describe.skipIf(files.length === 0)('reference shows', () => {
  it.each(files)('saves %s with every event unchanged', (file) => {
    const original = new Uint8Array(readFileSync(folder + file))
    const opened = importShow(original, file, DEFAULT_LIGHTS).show
    for (const saved of [exportShow(opened), exportShow(readProject(writeProject(opened)))]) {
      const before = parseMidi(original)
      const after = parseMidi(saved)
      expect(after.ppq).toBe(before.ppq)
      expect(after.tracks.map((t) => t.endTick)).toEqual(before.tracks.map((t) => t.endTick))
      const flat = (events: { tick: number; bytes: number[] }[]) => events.map((e) => `${e.tick}:${e.bytes}`)
      before.tracks.forEach((track, i) => {
        expect(flat(after.tracks[i].events).sort()).toEqual(flat(track.events).sort())
        // Values for the same control must also keep their order.
        for (const { out } of DEFAULT_LIGHTS) {
          const fade = (t: typeof track) => flat(t.events.filter((e) => e.bytes[0] === 0xb0 && e.bytes[1] === out.cc))
          expect(fade(after.tracks[i])).toEqual(fade(track))
        }
      })
    }
  })
})
