import type { Quantized } from '../core/quantize'
import { NOTE_NAMES, NoteIcon, type NoteLength } from './NoteIcon'

export interface QuantizeSettings {
  /** Percent. */
  strength: number
  ends: boolean
}

interface Props {
  settings: QuantizeSettings
  result: Quantized
  grid: NoteLength
  triplet: boolean
  onChange(settings: QuantizeSettings): void
  onApply(): void
  onCancel(): void
}

export function QuantizePanel({ settings, result, grid, triplet, onChange, onApply, onCancel }: Props) {
  const { count, merged } = result
  return (
    <>
      <span className="quantize-what">
        Snap {count} {count === 1 ? 'flash' : 'flashes'} to
        <span role="img" aria-label={NOTE_NAMES[grid]}>
          <NoteIcon length={grid} />
        </span>
        {triplet && 'triplets'}
      </span>
      <label className="strength">
        <span className="dim">Strength</span>
        <input
          type="range"
          min="0"
          max="100"
          step="5"
          value={settings.strength}
          onChange={(e) => onChange({ ...settings, strength: e.target.valueAsNumber })}
          // Hand the keyboard back, so the space bar still plays.
          onPointerUp={(e) => e.currentTarget.blur()}
        />
        <span>{settings.strength}%</span>
      </label>
      <div className="segments">
        <button aria-pressed={!settings.ends} onClick={() => onChange({ ...settings, ends: false })}>
          Starts
        </button>
        <button aria-pressed={settings.ends} onClick={() => onChange({ ...settings, ends: true })}>
          Starts and ends
        </button>
      </div>
      <span className="dim" role="status">
        {merged > 0 && `${merged} will merge with another`}
      </span>
      <div className="group end">
        <button onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={count === 0} onClick={onApply}>
          Quantize
        </button>
      </div>
    </>
  )
}
