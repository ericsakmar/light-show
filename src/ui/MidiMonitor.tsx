import { useEffect, useState } from 'react'
import type { MidiInput, MidiState } from '../midi/midiInput'
import { Dialog } from './Dialog'
import { MidiStatus } from './MidiStatus'

interface Control {
  id: string
  kind: 'Key' | 'Slider'
  device: string
  channel: number
  number: number
  value: number
}

interface Props {
  midi: MidiInput
  state: MidiState
  onTiming(): void
  onClose(): void
}

/** Shows every key and slider as it moves, to check that the controller is getting through. */
export function MidiMonitor({ midi, state, onTiming, onClose }: Props) {
  const [controls, setControls] = useState<Control[]>([])
  const [other, setOther] = useState('')

  useEffect(
    () =>
      midi.onMessage((message, device) => {
        if (message.kind === 'other') return setOther(message.name)
        const { channel, number, value } = message
        const kind = message.kind === 'key' ? 'Key' : 'Slider'
        const id = `${kind}/${device}/${channel}/${number}`
        const control = { id, kind, device, channel, number, value } as const
        setControls((list) =>
          list.some((c) => c.id === id)
            ? list.map((c) => (c.id === id ? control : c))
            : [...list, control].sort((a, b) => a.kind.localeCompare(b.kind) || a.channel - b.channel || a.number - b.number),
        )
      }),
    [midi],
  )

  const has = (kind: Control['kind']) => controls.some((c) => c.kind === kind)
  return (
    <Dialog title="MIDI connection" onClose={onClose}>
      <MidiStatus midi={midi} state={state} />
      {state.status === 'on' && (
        <>
          {controls.length === 0 ? (
            <p className="dim">Press a key and move a slider. Each one shows up here.</p>
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Control</th>
                    <th>Channel</th>
                    <th>Number</th>
                    <th>Value</th>
                    <th>Device</th>
                  </tr>
                </thead>
                <tbody>
                  {controls.map((c) => (
                    <tr key={c.id}>
                      <td>{c.kind}</td>
                      <td>{c.channel}</td>
                      <td>{c.number}</td>
                      <td>
                        <span className="meter">
                          <i style={{ width: `${(c.value / 127) * 100}%` }} />
                        </span>
                        {c.value}
                      </td>
                      <td className="dim">{c.device}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {has('Key') && !has('Slider') && (
            <p className="dim">
              Keys are getting through. If the sliders don’t, check the port setting on the Korg: it can send keys and
              sliders to different outputs.
            </p>
          )}
          {other && <p className="dim">Also received: {other}</p>}
        </>
      )}
      <div className="dialog-buttons">
        <button onClick={onTiming}>Check timing</button>
        <button onClick={onClose}>Close</button>
      </div>
    </Dialog>
  )
}
