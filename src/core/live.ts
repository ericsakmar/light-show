/** What the player is doing right now, whether or not it's being recorded. */
export class LiveInput {
  private held: boolean[] = []
  /** Last known slider positions. A slider's position is unknown until it moves. */
  private sliders: (number | null)[] = []
  private showing: boolean[] = []
  private listeners = new Set<() => void>()

  onChange = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  isHeld = (light: number) => this.held[light] ?? false
  sliderValue = (light: number) => this.sliders[light] ?? null
  heldLights = () => this.held.flatMap((down, light) => (down ? [light] : []))

  key(light: number, down: boolean) {
    if (this.isHeld(light) === down) return
    this.held[light] = down
    this.changed()
  }

  /** `visible` is false when the light is following a fade that's already recorded. */
  slider(light: number, value: number, visible = true) {
    this.sliders[light] = value
    this.showing[light] = visible && value > 0
    this.changed()
  }

  /** 0–127. */
  level(light: number): number {
    if (this.isHeld(light)) return 127
    return this.showing[light] ? this.sliders[light]! : 0
  }

  /** Lets go of the sliders, so one left up doesn't keep its light on. Their positions are still known. */
  settle() {
    this.showing = []
    this.changed()
  }

  private changed() {
    for (const listener of this.listeners) listener()
  }
}
