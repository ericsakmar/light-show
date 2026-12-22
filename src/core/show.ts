/** Ticks per quarter note used everywhere in the app, and in the files it writes. */
export const PPQ = 960

export interface LightSettings {
  name: string
  /** Positions on the stage preview that show this light, numbered from 1. */
  stageSpots: number[]
  /** What the rig expects. Channels are 1–16. */
  out: { channel: number; note: number; cc: number }
  /** What the controller sends. Kept apart from `out` on purpose. */
  in: { note: number | null; cc: number | null }
}

export interface Flash {
  light: number
  start: number
  end: number
  velocity: number
  /** null means the file ended the note with a velocity-0 note on. */
  releaseVelocity: number | null
}

export interface FadePoint {
  tick: number
  value: number
}

/** Each value holds until the next point. Several points may share a tick, so their order matters. */
export interface Fade {
  light: number
  points: FadePoint[]
  /** For recorded fades, every value as it was played, so tidying up can be redone from the original. */
  raw?: FadePoint[]
}

/** The start of a part of the song, such as a verse. Kept in the project, and never in the MIDI file. */
export interface Marker {
  tick: number
  name: string
}

/** A MIDI event the app doesn't use, kept so that it can be saved again. */
export interface OtherEvent {
  tick: number
  /** 0 is the tempo track, 1 is the notes and fades track. */
  track: 0 | 1
  bytes: number[]
}

export interface Show {
  name: string
  /** Microseconds per quarter note, as stored in MIDI, so the preview and the file always agree. */
  tempoUs: number
  mp3Name: string | null
  /** The time in the mp3, in seconds, that lines up with tick 0. */
  mp3Offset: number
  lights: LightSettings[]
  flashes: Flash[]
  fades: Fade[]
  /** In time order, with no two on the same tick. */
  markers: Marker[]
  other: OtherEvent[]
  endTick: number
}

const light = (n: number, note: number, cc: number): LightSettings => ({
  name: `Light ${n}`,
  stageSpots: [n],
  out: { channel: 1, note, cc },
  in: { note: null, cc: null },
})

/** The new rig's numbers for lights 5 to 8 aren't known yet. These carry on from the first four. */
export const DEFAULT_LIGHTS: LightSettings[] = [
  light(1, 60, 16),
  light(2, 62, 17),
  light(3, 64, 18),
  light(4, 65, 19),
  light(5, 67, 20),
  light(6, 69, 21),
  light(7, 71, 22),
  light(8, 72, 23),
]

const TIME_SIGNATURE_4_4 = [0xff, 0x58, 4, 4, 2, 24, 8]

function trackNameEvent(name: string, track: 0 | 1): OtherEvent {
  // One length byte holds up to 127.
  const text = [...new TextEncoder().encode(name)].slice(0, 127)
  return { tick: 0, track, bytes: [0xff, 0x03, text.length, ...text] }
}

/** Renames the show, including the track names inside the MIDI file. */
export function renameShow(show: Show, name: string): Show {
  const rest = show.other.filter((e) => !(e.tick === 0 && e.bytes[0] === 0xff && e.bytes[1] === 0x03))
  return { ...show, name, other: [trackNameEvent(name, 0), trackNameEvent(name, 1), ...rest] }
}

export function emptyShow(name: string, lights = DEFAULT_LIGHTS, bpm = 120): Show {
  return {
    name,
    tempoUs: bpmToUs(bpm),
    mp3Name: null,
    mp3Offset: 0,
    lights,
    flashes: [],
    fades: [],
    markers: [],
    other: [
      trackNameEvent(name, 0),
      // The app has no bars, but the original rig's files all say 4/4, so new ones do too.
      { tick: 0, track: 0, bytes: TIME_SIGNATURE_4_4 },
      trackNameEvent(name, 1),
    ],
    endTick: 0,
  }
}

export const MIN_BPM = 20
export const MAX_BPM = 400

export const bpmToUs = (bpm: number) =>
  Math.round(60e6 / Math.min(MAX_BPM, Math.max(MIN_BPM, bpm)))
export const usToBpm = (us: number) => Math.round(60e9 / us) / 1000

export const tickToSec = (tick: number, tempoUs: number) => (tick * tempoUs) / 1e6 / PPQ
export const secToTick = (sec: number, tempoUs: number) => (sec * 1e6 * PPQ) / tempoUs
