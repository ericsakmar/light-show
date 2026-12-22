import { tickToSec, PPQ } from '../core/show'

/** How far ahead clicks are handed to the audio clock. */
const LOOKAHEAD = 0.2
const START_DELAY = 0.05
export const COUNT_IN_BEATS = 4

export interface PlayerTiming {
  tempoUs: number
  /** The time in the mp3 that lines up with tick 0. */
  mp3Offset: number
  /** Show time, in seconds, at which playback stops. */
  end: number
}

/**
 * Plays the mp3 and the click. All times are show time in seconds, where 0 is tick 0.
 * The audio clock is the only clock: the interval below only queues clicks early, and never sets
 * when they sound.
 */
export class Player {
  onStop: () => void = () => {}
  /** Measured by the timing check: how late the user hears sound, on top of what the browser reports. */
  correction = 0

  private ctx: AudioContext | null = null
  private buffer: AudioBuffer | null = null
  private source: AudioBufferSourceNode | null = null
  private clicks = new Set<OscillatorNode>()
  private pump: ReturnType<typeof setInterval> | undefined
  private timing: PlayerTiming = { tempoUs: 500_000, mp3Offset: 0, end: 0 }
  private clickOn = false
  private nextBeat = 0
  private running = false
  /** Show time `startPos` is heard when the audio clock reads `startClock`. */
  private startPos = 0
  private startClock = 0
  /** How long before `startPos` the count-in begins, in seconds, and the beat it leads up to. */
  private countLength = 0
  private countTo: number | null = null

  get playing() {
    return this.running
  }

  private context() {
    return (this.ctx ??= new AudioContext({ latencyHint: 'interactive' }))
  }

  decode(data: ArrayBuffer): Promise<AudioBuffer> {
    return this.context().decodeAudioData(data)
  }

  /** What the listener is hearing now, allowing for the delay before sound leaves the computer. */
  position(): number {
    return Math.max(this.startPos, this.positionAt(performance.now()))
  }

  /** Which count-in click is sounding, from 1, or null if there isn't one. */
  count(): number | null {
    if (!this.running || this.countTo === null) return null
    const beat = Math.floor(this.positionAt(performance.now()) / this.beatLength + 1e-6)
    const count = beat - (this.countTo - COUNT_IN_BEATS) + 1
    return count >= 1 && count <= COUNT_IN_BEATS ? count : null
  }

  /**
   * What the listener was hearing at a moment given by an event's `timeStamp`. During a count-in
   * this is before the position playback starts from.
   */
  positionAt(time: number): number {
    if (!this.running || !this.ctx) return this.startPos
    const heard = this.rawClockAt(time) - this.correction - this.startClock
    return Math.min(this.timing.end, this.startPos + Math.max(-this.countLength, heard))
  }

  /** The audio clock's reading for the sound leaving the computer at a moment, without the correction. */
  rawClockAt(time: number): number {
    const ctx = this.context()
    const estimate = ctx.currentTime - (ctx.outputLatency || 0) + (time - performance.now()) / 1000
    // This is steadier than currentTime, which moves in jumps, but it can be out of date after a pause.
    const { contextTime = 0, performanceTime = 0 } = ctx.getOutputTimestamp()
    const measured = contextTime + (time - performanceTime) / 1000
    return performanceTime > 0 && Math.abs(measured - estimate) < 0.1 ? measured : estimate
  }

  /** Plays a run of clicks on their own, for the timing check. */
  playClicks(count: number, gap: number) {
    this.pause()
    const ctx = this.context()
    void ctx.resume()
    const first = ctx.currentTime + 0.6
    const clicks = Array.from({ length: count }, (_, i) => this.scheduleClick(first + i * gap))
    const ended = new Promise<void>((resolve, reject) => {
      clicks[count - 1].addEventListener('ended', () => (stopped ? reject() : resolve()))
    })
    let stopped = false
    const stop = () => {
      stopped = true
      this.cancelClicks()
    }
    return { first, ended, stop }
  }

  play({ countIn = false } = {}) {
    if (this.running) return
    const ctx = this.context()
    void ctx.resume()
    this.running = true
    this.countTo = null
    this.countLength = 0
    if (countIn) {
      // Count on the song's own beats, up to the first beat of the song or the next one from here.
      this.countTo = Math.max(0, Math.ceil(this.startPos / this.beatLength - 1e-6))
      this.countLength = Math.max(0, this.startPos - (this.countTo - COUNT_IN_BEATS) * this.beatLength)
    }
    this.startClock = ctx.currentTime + START_DELAY + this.countLength
    if (this.buffer) {
      const at = this.startPos + this.timing.mp3Offset
      if (at < this.buffer.duration) {
        this.source = ctx.createBufferSource()
        this.source.buffer = this.buffer
        this.source.connect(ctx.destination)
        this.source.start(this.startClock + Math.max(0, -at), Math.max(0, at))
      }
    }
    this.resetClicks()
    this.pump = setInterval(() => this.tick(), 25)
    this.tick()
  }

  pause() {
    if (!this.running) return
    this.startPos = this.position()
    this.running = false
    clearInterval(this.pump)
    this.source?.stop()
    this.source?.disconnect()
    this.source = null
    this.cancelClicks()
    this.onStop()
  }

  seek(sec: number) {
    this.restart(() => {
      this.startPos = sec
    })
  }

  setBuffer(buffer: AudioBuffer | null) {
    if (buffer !== this.buffer) this.restart(() => (this.buffer = buffer))
  }

  setTiming(timing: PlayerTiming) {
    const now = this.timing
    if (now.tempoUs === timing.tempoUs && now.mp3Offset === timing.mp3Offset && now.end === timing.end) return
    // The tempo only moves the clicks. Leave the mp3 playing, so the user can tap along to it.
    if (now.mp3Offset === timing.mp3Offset) {
      this.timing = timing
      return this.setClick(this.clickOn)
    }
    this.restart(() => (this.timing = timing))
  }

  setClick(on: boolean) {
    this.clickOn = on
    this.cancelClicks()
    if (this.running) this.resetClicks()
  }

  /** Make a change, carrying on from the same place if playing. */
  private restart(change: () => void) {
    const wasRunning = this.running
    const onStop = this.onStop
    this.onStop = () => {}
    this.pause()
    this.onStop = onStop
    change()
    if (wasRunning) this.play()
  }

  private tick() {
    if (!this.ctx) return
    if (this.position() >= this.timing.end) return this.pause()
    const until = this.ctx.currentTime + LOOKAHEAD
    for (; this.beatClock(this.nextBeat) < until; this.nextBeat++) {
      const counting = this.countTo !== null && this.nextBeat < this.countTo
      if (counting || this.clickOn) this.scheduleClick(this.beatClock(this.nextBeat))
    }
  }

  private get beatLength() {
    return tickToSec(PPQ, this.timing.tempoUs)
  }

  private beatClock(beat: number) {
    return this.startClock + tickToSec(beat * PPQ, this.timing.tempoUs) - this.startPos
  }

  private resetClicks() {
    if (!this.ctx) return
    const from = this.startPos + Math.max(-this.countLength, this.ctx.currentTime - this.startClock)
    const first = this.countTo === null ? 0 : this.countTo - COUNT_IN_BEATS
    this.nextBeat = Math.max(first, Math.ceil(from / this.beatLength - 1e-6))
  }

  private scheduleClick(at: number) {
    const ctx = this.context()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.value = 1800
    gain.gain.setValueAtTime(0.7, at)
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.04)
    osc.connect(gain).connect(ctx.destination)
    osc.start(at)
    osc.stop(at + 0.05)
    osc.onended = () => this.clicks.delete(osc)
    this.clicks.add(osc)
    return osc
  }

  private cancelClicks() {
    for (const osc of this.clicks) {
      osc.stop()
      osc.disconnect()
    }
    this.clicks.clear()
  }
}
