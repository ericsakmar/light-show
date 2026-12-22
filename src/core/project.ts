import { checkLights, fillLights } from './lightSettings'
import type { FadePoint, LightSettings, Marker, Show } from './show'

const APP = 'light-show-editor'
const VERSION = 1

const toPairs = (points: FadePoint[]) => points.map((p) => [p.tick, p.value])

/** The project file holds what MIDI can't: the mp3's name and line-up, and the light settings. */
export function writeProject(show: Show): string {
  return JSON.stringify({
    app: APP,
    version: VERSION,
    show: {
      ...show,
      // Pairs keep long fades small.
      fades: show.fades.map((f) => ({ light: f.light, points: toPairs(f.points), raw: f.raw && toPairs(f.raw) })),
    },
  })
}

export function readProject(text: string): Show {
  let file: any
  try {
    file = JSON.parse(text)
  } catch {
    throw new Error('This isn’t a light show project.')
  }
  if (file?.app !== APP || typeof file.show !== 'object') throw new Error('This isn’t a light show project.')
  if (file.version > VERSION) {
    throw new Error('This project was saved by a newer version of the editor. Reload the page to update.')
  }
  try {
    return readShow(file.show)
  } catch {
    throw new Error('This project file is damaged.')
  }
}

function must(ok: boolean): asserts ok {
  if (!ok) throw new Error()
}
function int(v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  must(Number.isInteger(v) && (v as number) >= min && (v as number) <= max)
  return v as number
}
function list(v: unknown): any[] {
  must(Array.isArray(v))
  return v
}

function readShow(s: any): Show {
  must(typeof s.name === 'string')
  must(s.mp3Name === null || typeof s.mp3Name === 'string')
  must(Number.isFinite(s.mp3Offset))
  const lights = readLights(s.lights)
  const light = (v: unknown) => int(v, 0, lights.length - 1)
  return {
    name: s.name,
    tempoUs: int(s.tempoUs, 1, 0xffffff),
    mp3Name: s.mp3Name,
    mp3Offset: s.mp3Offset,
    lights,
    flashes: list(s.flashes).map((f) => {
      const start = int(f.start)
      return {
        light: light(f.light),
        start,
        end: int(f.end, start),
        velocity: int(f.velocity, 1, 127),
        releaseVelocity: f.releaseVelocity === null ? null : int(f.releaseVelocity, 0, 127),
      }
    }),
    fades: list(s.fades).map((f) => ({
      light: light(f.light),
      points: readPoints(f.points),
      ...(f.raw ? { raw: readPoints(f.raw) } : {}),
    })),
    // Projects from before there were markers don't have any.
    markers: readMarkers(s.markers ?? []),
    other: list(s.other).map((e) => ({
      tick: int(e.tick),
      track: int(e.track, 0, 1) as 0 | 1,
      bytes: list(e.bytes).map((b) => int(b, 0, 255)),
    })),
    endTick: int(s.endTick),
  }
}

function readMarkers(value: unknown): Marker[] {
  let last = -1
  return list(value).map(({ tick, name }) => {
    must(typeof name === 'string')
    return { tick: (last = int(tick, last + 1)), name }
  })
}

function readPoints(value: unknown): FadePoint[] {
  const pairs = list(value)
  must(pairs.length > 0)
  let last = 0
  return pairs.map(([tick, level]) => ({ tick: (last = int(tick, last)), value: int(level, 0, 127) }))
}

/** Also used for settings remembered by the browser. Throws if they aren't usable. */
export function readLights(value: unknown): LightSettings[] {
  const optional = (v: unknown) => (v === null ? null : int(v, 0, 127))
  const lights = list(value).map((l): LightSettings => {
    must(typeof l.name === 'string')
    return {
      name: l.name,
      stageSpots: list(l.stageSpots).map((n) => int(n)),
      out: { channel: int(l.out.channel), note: int(l.out.note), cc: int(l.out.cc) },
      in: { note: optional(l.in.note), cc: optional(l.in.cc) },
    }
  })
  must(lights.length > 0 && checkLights(lights).length === 0)
  return fillLights(lights)
}
