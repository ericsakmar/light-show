import { PPQ, type Show } from './show'

interface Row {
  tick: number
  /** Order within a tick. */
  rank: number
  bytes: number[]
}

const vlq = (n: number) => {
  const out = [n & 127]
  while ((n = Math.floor(n / 128))) out.unshift((n & 127) | 128)
  return out
}
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]

/** Writes a format 1 MIDI file: tempo on the first track, everything else on the second. */
export function exportShow(show: Show): Uint8Array<ArrayBuffer> {
  const us = show.tempoUs
  const tempo: Row[] = [{ tick: 0, rank: 1, bytes: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] }]
  const main: Row[] = []

  for (const { tick, track, bytes } of show.other) {
    const rank = bytes[0] === 0xff ? 0 : 3
    ;(track === 0 ? tempo : main).push({ tick, rank, bytes })
  }
  // A light's fade values can share a tick, and the last one wins, so keep them in order.
  const fades = show.fades.filter((f) => f.points.length).sort((a, b) => a.points[0].tick - b.points[0].tick)
  for (const { light, points } of fades) {
    const { channel, cc } = show.lights[light].out
    for (const { tick, value } of points) main.push({ tick, rank: 4, bytes: [0xb0 + channel - 1, cc, value] })
  }
  for (const f of show.flashes) {
    const { channel, note } = show.lights[f.light].out
    main.push({ tick: f.start, rank: 5, bytes: [0x90 + channel - 1, note, f.velocity] })
    main.push({
      tick: f.end,
      // End one flash before starting the next, unless this one has no length.
      rank: f.end > f.start ? 2 : 6,
      bytes:
        f.releaseVelocity === null ? [0x90 + channel - 1, note, 0] : [0x80 + channel - 1, note, f.releaseVelocity],
    })
  }

  const out = [...ascii('MThd'), ...u32(6), 0, 1, 0, 2, PPQ >> 8, PPQ & 255]
  for (const body of [trackBody(tempo, 0), trackBody(main, show.endTick)]) {
    out.push(...ascii('MTrk'), ...u32(body.length))
    for (const byte of body) out.push(byte)
  }
  return new Uint8Array(out)
}

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))

function trackBody(rows: Row[], endTick: number): number[] {
  rows.sort((a, b) => a.tick - b.tick || a.rank - b.rank)
  const body: number[] = []
  let now = 0
  for (const { tick, bytes } of rows) {
    body.push(...vlq(tick - now), ...bytes)
    now = tick
  }
  body.push(...vlq(Math.max(0, endTick - now)), 0xff, 0x2f, 0)
  return body
}
