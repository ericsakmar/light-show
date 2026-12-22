import type { Items } from '../core/edit'
import { formatTime } from '../core/format'
import { tickToSec, type LightSettings } from '../core/show'

interface Props {
  items: Items
  lights: LightSettings[]
  tempoUs: number
  /** Why the edit being dragged can't be dropped here. */
  problem?: string
  /** Percent. */
  onBrightness(percent: number): void
  onBrightnessDone(): void
  onDelete(): void
}

export function PickedPanel({ items, lights, tempoUs, problem, onBrightness, onBrightnessDone, onDelete }: Props) {
  const { flashes, fades } = items
  const time = (tick: number) => formatTime(tickToSec(tick, tempoUs))
  const describe = () => {
    if (flashes.length > 1) return `${flashes.length} flashes`
    if (flashes.length === 1) return `${lights[flashes[0].light].name} flash, ${time(flashes[0].start)} to ${time(flashes[0].end)}`
    const [{ light, points }] = fades
    return `${lights[light].name} fade, ${time(points[0].tick)} to ${time(points[points.length - 1].tick)}`
  }
  const brightness = flashes.length ? Math.round((Math.max(...flashes.map((f) => f.velocity)) / 127) * 100) : 0
  return (
    <>
      <span>{describe()}</span>
      {problem ? (
        <span className="problem">{problem}</span>
      ) : flashes.length > 0 ? (
        <label className="strength">
          <span className="dim">Brightness</span>
          <input
            type="range"
            min="1"
            max="100"
            value={brightness}
            onChange={(e) => onBrightness(e.target.valueAsNumber)}
            onPointerUp={(e) => e.currentTarget.blur()}
            onBlur={onBrightnessDone}
          />
          <span>{brightness}%</span>
        </label>
      ) : (
        <span className="dim">Drag an end to stretch it, or a point to reshape it</span>
      )}
      <button onClick={onDelete}>Delete</button>
    </>
  )
}
