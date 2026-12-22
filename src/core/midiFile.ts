/** Reads the Standard MIDI File format. Knows nothing about lights. */

export interface RawEvent {
  tick: number
  /** The complete message, with running status written out. */
  bytes: number[]
}

export interface RawTrack {
  events: RawEvent[]
  endTick: number
}

export interface RawMidi {
  ppq: number
  tracks: RawTrack[]
}

export function parseMidi(data: Uint8Array): RawMidi {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let p = 0

  const byte = () => {
    if (p >= data.length) throw new Error('This MIDI file is cut short.')
    return data[p++]
  }
  const u16 = () => (byte() << 8) | byte()
  const u32 = () => {
    if (p + 4 > data.length) throw new Error('This MIDI file is cut short.')
    const v = view.getUint32(p)
    p += 4
    return v
  }
  const id = () => String.fromCharCode(byte(), byte(), byte(), byte())
  const vlq = () => {
    let v = 0
    let b: number
    do {
      b = byte()
      v = v * 128 + (b & 127)
    } while (b & 128)
    return v
  }

  if (data.length < 14 || id() !== 'MThd') throw new Error('This isn’t a MIDI file.')
  const headerEnd = u32() + 8
  const format = u16()
  u16() // Track count. The chunks themselves are the better guide.
  const ppq = u16()
  if (format === 2) throw new Error('This MIDI file holds separate patterns, which the editor can’t read.')
  if (ppq & 0x8000 || ppq === 0) throw new Error('This MIDI file uses film timecode, which the editor can’t read.')
  p = headerEnd

  const tracks: RawTrack[] = []
  while (p + 8 <= data.length) {
    const kind = id()
    const end = u32() + p
    if (end > data.length) throw new Error('This MIDI file is cut short.')
    if (kind === 'MTrk') tracks.push(readTrack(end))
    p = end
  }
  return { ppq, tracks }

  function readTrack(end: number): RawTrack {
    const events: RawEvent[] = []
    let tick = 0
    let status = 0
    while (p < end) {
      tick += vlq()
      if (data[p] & 0x80) status = byte()
      if (status < 0x80) throw new Error('This MIDI file is damaged.')

      const start = p
      if (status === 0xff) {
        const type = byte()
        const length = vlq()
        p += length
        if (type === 0x2f) return { events, endTick: tick }
      } else if (status === 0xf0 || status === 0xf7) {
        const length = vlq()
        p += length
      } else {
        const kind = status >> 4
        p += kind === 0xc || kind === 0xd ? 1 : 2
      }
      if (p > end) throw new Error('This MIDI file is damaged.')
      events.push({ tick, bytes: [status, ...data.subarray(start, p)] })
    }
    return { events, endTick: tick }
  }
}
