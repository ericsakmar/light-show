import type { Show } from './show'

/** The parts of a show that undo covers. The name, tempo, line-up and light settings stay put. */
type Lighting = Pick<Show, 'flashes' | 'fades' | 'markers' | 'endTick'>

interface Step {
  /** What was done, such as “recording pass”. */
  label: string
  lighting: Lighting
}

export interface History {
  past: Step[]
  future: Step[]
}

export const NO_HISTORY: History = { past: [], future: [] }
const LIMIT = 100

const lightingOf = ({ flashes, fades, markers, endTick }: Show): Lighting => ({ flashes, fades, markers, endTick })

/** Call with the show as it was before the change. */
export function remember(history: History, before: Show, label: string): History {
  return { past: [...history.past, { label, lighting: lightingOf(before) }].slice(-LIMIT), future: [] }
}

export function undo({ past, future }: History, show: Show): { history: History; show: Show; label: string } | null {
  const step = past.at(-1)
  if (!step) return null
  const undone = { label: step.label, lighting: lightingOf(show) }
  return {
    history: { past: past.slice(0, -1), future: [...future, undone] },
    show: { ...show, ...step.lighting },
    label: step.label,
  }
}

export function redo({ past, future }: History, show: Show): { history: History; show: Show; label: string } | null {
  const step = future.at(-1)
  if (!step) return null
  const redone = { label: step.label, lighting: lightingOf(show) }
  return {
    history: { past: [...past, redone], future: future.slice(0, -1) },
    show: { ...show, ...step.lighting },
    label: step.label,
  }
}
