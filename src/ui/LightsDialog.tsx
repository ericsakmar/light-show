import { useEffect, useState } from 'react'
import { checkLights, countClashes } from '../core/lightSettings'
import type { LightSettings, Show } from '../core/show'
import type { MidiInput, MidiState } from '../midi/midiInput'
import { Dialog } from './Dialog'
import { MidiStatus } from './MidiStatus'

interface Props {
  lights: LightSettings[]
  show: Show | null
  midi: MidiInput
  midiState: MidiState
  onSave(lights: LightSettings[]): void
  onClose(): void
}

interface Draft {
  light: LightSettings
  /** Kept as typed until saved. */
  spots: string
  channel: string
  note: string
  cc: string
}

const toNumber = (text: string) => (text.trim() === '' ? NaN : Number(text))

export function LightsDialog({ lights, show, midi, midiState, onSave, onClose }: Props) {
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    lights.map((light) => ({
      light,
      spots: light.stageSpots.join(', '),
      channel: String(light.out.channel),
      note: String(light.out.note),
      cc: String(light.out.cc),
    })),
  )
  const [learning, setLearning] = useState<number | null>(null)

  const edit = (i: number, change: Partial<Draft>) =>
    setDrafts((all) => all.map((d, n) => (n === i ? { ...d, ...change } : d)))

  useEffect(() => {
    if (learning === null) return
    return midi.onMessage((message) => {
      if (message.kind === 'other' || (message.kind === 'key' && !message.down)) return
      const control = message.kind === 'key' ? 'note' : 'cc'
      setDrafts((all) =>
        all.map((d, n) => {
          // A key or slider plays one light, so take it from any light that had it.
          const now = n === learning ? message.number : d.light.in[control] === message.number ? null : d.light.in[control]
          return now === d.light.in[control] ? d : { ...d, light: { ...d.light, in: { ...d.light.in, [control]: now } } }
        }),
      )
    })
  }, [midi, learning])

  const result = drafts.map(
    ({ light, spots, channel, note, cc }): LightSettings => ({
      ...light,
      name: light.name.trim(),
      stageSpots: spots.split(/[\s,]+/).filter(Boolean).map(Number),
      out: { channel: toNumber(channel), note: toNumber(note), cc: toNumber(cc) },
    }),
  )
  const problems = checkLights(result)
  const clashes = show && problems.length === 0 ? countClashes(show, result) : 0

  const field = (i: number, key: 'spots' | 'channel' | 'note' | 'cc', label: string) => (
    <td>
      <input
        aria-label={`${label} for ${drafts[i].light.name}`}
        className={key === 'spots' ? 'spots' : 'number'}
        inputMode={key === 'spots' ? 'text' : 'numeric'}
        value={drafts[i][key]}
        onChange={(e) => edit(i, { [key]: e.target.value })}
      />
    </td>
  )

  return (
    <Dialog title="Light settings" onClose={onClose}>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th colSpan={2} />
              <th colSpan={3}>Saved for the rig</th>
              <th colSpan={3}>Your controller</th>
            </tr>
            <tr>
              <th>Name</th>
              <th>Stage spots</th>
              <th>Channel</th>
              <th>Note</th>
              <th>CC</th>
              <th>Key</th>
              <th>Slider</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {drafts.map((d, i) => (
              <tr key={i} className={learning === i ? 'learning' : ''}>
                <td>
                  <input
                    aria-label={`Name of light ${i + 1}`}
                    value={d.light.name}
                    onChange={(e) => edit(i, { light: { ...d.light, name: e.target.value } })}
                  />
                </td>
                {field(i, 'spots', 'Stage spots')}
                {field(i, 'channel', 'Channel')}
                {field(i, 'note', 'Note')}
                {field(i, 'cc', 'CC')}
                <td>{d.light.in.note ?? <span className="dim">None</span>}</td>
                <td>{d.light.in.cc ?? <span className="dim">None</span>}</td>
                <td>
                  <button
                    aria-label={`Learn ${d.light.name}`}
                    aria-pressed={learning === i}
                    disabled={midiState.status !== 'on'}
                    onClick={() => setLearning(learning === i ? null : i)}
                  >
                    {learning === i ? 'Done' : 'Learn'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {learning === null ? (
        <MidiStatus midi={midi} state={midiState} />
      ) : (
        <p className="midi-status">Press a key and move a slider for {drafts[learning].light.name}.</p>
      )}
      {problems.length > 0 && (
        <ul className="problems" role="alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {clashes > 0 && (
        <p className="problems" role="alert">
          The opened file already has {clashes} other events on these numbers. They’ll also control these lights in the
          saved file.
        </p>
      )}
      <div className="dialog-buttons">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={problems.length > 0} onClick={() => onSave(result)}>
          Save settings
        </button>
      </div>
    </Dialog>
  )
}
