import { readMessage, type MidiMessage } from '../core/midiMessage'

export type MidiState =
  | { status: 'off' | 'asking' | 'unsupported' | 'refused' }
  | { status: 'on'; devices: string[] }

type Listener = (message: MidiMessage, device: string, time: number) => void

/** Listens to every connected MIDI device, including ones plugged in later. */
export class MidiInput {
  private state: MidiState = { status: 'off' }
  private access: MIDIAccess | null = null
  private stateListeners = new Set<() => void>()
  private messageListeners = new Set<Listener>()

  getState = () => this.state

  onState = (listener: () => void) => {
    this.stateListeners.add(listener)
    return () => void this.stateListeners.delete(listener)
  }

  onMessage(listener: Listener) {
    this.messageListeners.add(listener)
    return () => void this.messageListeners.delete(listener)
  }

  /** Connects without asking, if the user has already allowed it. */
  async connectIfAllowed() {
    try {
      const permission = await navigator.permissions.query({ name: 'midi' as PermissionName })
      if (permission.state === 'granted') await this.connect()
    } catch {
      // This browser can't say, so wait until the user asks to connect.
    }
  }

  async connect() {
    if (this.access || this.state.status === 'asking') return
    if (!navigator.requestMIDIAccess) return this.setState({ status: 'unsupported' })
    this.setState({ status: 'asking' })
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false })
    } catch {
      return this.setState({ status: 'refused' })
    }
    this.access.onstatechange = () => this.refresh()
    this.refresh()
  }

  private refresh() {
    const inputs = [...this.access!.inputs.values()].filter((input) => input.state === 'connected')
    for (const input of inputs) {
      const device = input.name ?? 'Unnamed device'
      input.onmidimessage = (e) => {
        const message = e.data && readMessage(e.data)
        if (message) for (const listener of this.messageListeners) listener(message, device, e.timeStamp)
      }
    }
    this.setState({ status: 'on', devices: inputs.map((input) => input.name ?? 'Unnamed device') })
  }

  private setState(state: MidiState) {
    this.state = state
    for (const listener of this.stateListeners) listener()
  }
}
