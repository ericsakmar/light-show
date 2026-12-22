/** Seconds between calibration clicks. Slow enough that a long delay can't be mistaken for the next click. */
export const CLICK_GAP = 0.75
export const TAPS_NEEDED = 12
/** The first few taps are for finding the beat. */
const WARM_UP = 3
/** Taps can be this early. Anything earlier is a late tap for the click before. */
const EARLIEST = 0.2

const median = (list: number[]) => {
  const sorted = [...list].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Seconds from the closest click to a tap. Positive is late. */
export function tapError(tap: number, firstClick: number): number {
  const since = tap - firstClick + EARLIEST
  return since - Math.floor(since / CLICK_GAP) * CLICK_GAP - EARLIEST
}

/** The typical delay in seconds, or null if the taps are too uneven to trust. */
export function measureDelay(errors: number[]): number | null {
  const used = errors.slice(WARM_UP)
  if (used.length < 5) return null
  const delay = median(used)
  const spread = median(used.map((e) => Math.abs(e - delay)))
  return spread > 0.035 ? null : Math.round(delay * 1000) / 1000
}
