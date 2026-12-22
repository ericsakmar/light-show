export type MidiMessage =
  | { kind: 'key'; channel: number; number: number; value: number; down: boolean }
  | { kind: 'slider'; channel: number; number: number; value: number }
  | { kind: 'other'; name: string }

const OTHER: Record<number, string> = {
  0xa: 'Key pressure',
  0xc: 'Program change',
  0xd: 'Channel pressure',
  0xe: 'Pitch bend',
}

/** Reads one message from a controller. Channels are 1–16. Timing messages return null. */
export function readMessage(data: ArrayLike<number>): MidiMessage | null {
  const [status, number, value] = [data[0], data[1], data[2]]
  if (status === undefined || status >= 0xf0) return null
  const channel = (status & 15) + 1
  switch (status >> 4) {
    case 8:
      return { kind: 'key', channel, number, value: 0, down: false }
    case 9:
      return { kind: 'key', channel, number, value, down: value > 0 }
    case 0xb:
      return { kind: 'slider', channel, number, value }
    default:
      return { kind: 'other', name: `${OTHER[status >> 4] ?? 'Unknown message'} on channel ${channel}` }
  }
}
