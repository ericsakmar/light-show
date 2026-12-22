const PAUSE = 2000

/** Works out a tempo from taps, given their times in milliseconds. */
export class TapTempo {
  private taps: number[] = []

  /** Returns the tempo so far, or null until there are enough taps to tell. */
  tap(time: number): number | null {
    const last = this.taps.at(-1)
    if (last !== undefined && time - last > PAUSE) this.taps = []
    this.taps.push(time)
    if (this.taps.length < 4) return null
    return Math.round((60_000 * (this.taps.length - 1) * 10) / (time - this.taps[0])) / 10
  }
}
