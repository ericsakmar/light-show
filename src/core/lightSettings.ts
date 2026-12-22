import type { LightSettings, Show } from './show'

export const STAGE_SPOTS = 8
/** Controls 120–127 are reserved for commands such as "all notes off". */
export const MAX_CC = 119

const whole = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max

/** Returns what's wrong with the settings, in words for the user. Empty means they're fine. */
export function checkLights(lights: LightSettings[]): string[] {
  const problems: string[] = []
  const notes = new Map<string, string>()
  const ccs = new Map<string, string>()
  const spots = new Map<number, string>()

  lights.forEach((light, i) => {
    const name = light.name.trim() || `Light ${i + 1}`
    const { channel, note, cc } = light.out
    if (!light.name.trim()) problems.push(`${name} needs a name.`)
    if (!whole(channel, 1, 16)) problems.push(`${name}: the channel must be 1 to 16.`)
    if (!whole(note, 0, 127)) problems.push(`${name}: the note must be 0 to 127.`)
    if (!whole(cc, 0, MAX_CC)) problems.push(`${name}: the CC must be 0 to ${MAX_CC}.`)

    const claim = <K>(taken: Map<K, string>, key: K, what: string) => {
      const other = taken.get(key)
      if (other) problems.push(`${other} and ${name} both use ${what}.`)
      else taken.set(key, name)
    }
    claim(notes, `${channel}:${note}`, `note ${note} on channel ${channel}`)
    claim(ccs, `${channel}:${cc}`, `CC ${cc} on channel ${channel}`)
    for (const spot of light.stageSpots) {
      if (!whole(spot, 1, STAGE_SPOTS)) problems.push(`${name}: stage spots are 1 to ${STAGE_SPOTS}.`)
      else claim(spots, spot, `stage spot ${spot}`)
    }
  })
  return problems
}

/**
 * Counts events kept from an opened file that would look like one of these lights in the saved file.
 * They'd change what the light does, so the user should know.
 */
export function countClashes(show: Show, lights: LightSettings[]): number {
  return show.other.filter(({ bytes: [status, number] }) =>
    lights.some(({ out }) => {
      if ((status & 15) !== out.channel - 1) return false
      const kind = status >> 4
      return ((kind === 8 || kind === 9) && number === out.note) || (kind === 0xb && number === out.cc)
    }),
  ).length
}
