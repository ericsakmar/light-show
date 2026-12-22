import type { Show } from './show'

/** True for a show made when there were half as many lights: the second half has nothing to do. */
export function usesFirstHalf({ lights, flashes, fades }: Show): boolean {
  const half = lights.length / 2
  const items = [...flashes, ...fades]
  return items.length > 0 && items.every((item) => item.light < half)
}

/** Makes the second half of the lights do the same as the first, as they did on the old rig. */
export function copyToSecondHalf(show: Show): Show {
  const half = show.lights.length / 2
  const both = <T extends { light: number }>(items: T[]) => items.flatMap((item) => [item, { ...item, light: item.light + half }])
  return { ...show, flashes: both(show.flashes), fades: both(show.fades) }
}
