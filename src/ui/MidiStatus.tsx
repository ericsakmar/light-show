import type { MidiInput, MidiState } from '../midi/midiInput'

/** Says how the controller connection is going, and what to do about it. */
export function MidiStatus({ midi, state }: { midi: MidiInput; state: MidiState }) {
  switch (state.status) {
    case 'off':
      return (
        <div className="midi-status">
          <p>The browser will ask if this page can use your MIDI devices.</p>
          <button className="primary" onClick={() => void midi.connect()}>
            Connect
          </button>
        </div>
      )
    case 'asking':
      return <p className="midi-status">Choose “Allow” when the browser asks about MIDI devices.</p>
    case 'unsupported':
      return <p className="midi-status">This browser can’t use MIDI devices. Open this page in Chrome or Edge on a computer.</p>
    case 'refused':
      return (
        <p className="midi-status">
          The browser blocked MIDI devices. Click the icon beside the page address, allow MIDI devices, then reload the
          page.
        </p>
      )
    case 'on':
      return (
        <p className="midi-status">
          {state.devices.length
            ? `Connected: ${state.devices.join(', ')}`
            : 'No MIDI device found. Plug one in and it will appear here.'}
        </p>
      )
  }
}
