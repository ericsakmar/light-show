import { useImperativeHandle, useRef, type Ref } from 'react'
import { STAGE_SPOTS } from '../core/lightSettings'
import type { LightSettings } from '../core/show'

const SPACING = 168
/** The stands hold up one long bar, and sit between lights. */
const STANDS = [800 - 2 * SPACING, 800 + 2 * SPACING]
const VIEW = { x: 100, y: 258, width: 1400, height: 330 }
const SPOTS = Array.from({ length: STAGE_SPOTS }, (_, i) => ({
  number: i + 1,
  x: 800 + (i - (STAGE_SPOTS - 1) / 2) * SPACING,
}))
const percent = (x: number) => `${((x - VIEW.x) / VIEW.width) * 100}%`

const BEAM = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-110 340 220 248" width="440" height="496"><defs><filter id="b" x="-40%" y="-130%" width="180%" height="360%"><feGaussianBlur stdDeviation="7"/></filter><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe3b0" stop-opacity=".88"/><stop offset="1" stop-color="#ffb855" stop-opacity=".2"/></linearGradient></defs><path d="M-25 370L25 370L70 556L-70 556Z" fill="url(#g)" filter="url(#b)"/><ellipse cy="556" rx="70" ry="13" fill="#ffd792" opacity=".8" filter="url(#b)"/><ellipse cy="370" rx="34" ry="11" fill="#ffd085" filter="url(#b)"/><ellipse cy="370" rx="26" ry="5.5" fill="#fff4dd"/></svg>`,
)}`

export interface StageHandle {
  /** One brightness per light, 0–127. */
  setLevels(levels: number[]): void
}

export function Stage({ lights, ref }: { lights: LightSettings[]; ref: Ref<StageHandle> }) {
  const beams = useRef<(HTMLImageElement | null)[]>([])
  const labels = useRef<(HTMLElement | null)[]>([])
  const lightAt = SPOTS.map((spot) => lights.findIndex((l) => l.stageSpots.includes(spot.number)))

  // Updated straight on the page, many times a second, without going through React.
  useImperativeHandle(ref, () => ({
    setLevels(levels) {
      lightAt.forEach((light, i) => {
        const level = light < 0 ? 0 : (levels[light] ?? 0)
        const beam = beams.current[i]
        const label = labels.current[i]
        if (beam) beam.style.opacity = String(level / 127)
        const text = level ? `${Math.max(1, Math.round((level / 127) * 100))}%` : 'Off'
        if (label && label.textContent !== text) label.textContent = text
      })
    },
  }))

  return (
    <section className="stage" aria-label="Stage preview">
      <div className="rig">
        <svg viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.width} ${VIEW.height}`} aria-hidden="true">
          <defs>
            <linearGradient id="metal" x1="0" x2="1">
              <stop offset="0" stopColor="#3a3d43" />
              <stop offset=".35" stopColor="#6a6e76" />
              <stop offset="1" stopColor="#33363b" />
            </linearGradient>
          </defs>
          {STANDS.map((x) => (
            <g key={x}>
              <path
                d={`M${x} 486L${x - 84} 566M${x} 486L${x + 84} 566M${x} 486V572`}
                stroke="#5d6169"
                strokeWidth="7"
                strokeLinecap="round"
              />
              <rect x={x - 5} y="282" width="10" height="214" fill="url(#metal)" />
              <rect x={x - 9} y="418" width="18" height="24" rx="3" fill="#777b84" />
            </g>
          ))}
          <rect x="140" y="276" width="1320" height="12" rx="6" fill="#7b7f88" />
          {STANDS.map((x) => (
            <rect key={x} x={x - 13} y="269" width="26" height="26" rx="4" fill="#92969f" />
          ))}
          {SPOTS.map(({ x, number }) => (
            <g key={number}>
              <rect x={x - 8} y="272" width="16" height="26" rx="3" fill="#8a8e97" />
              <path d={`M${x - 31} 336V302H${x + 31}V336`} fill="none" stroke="#8a8e97" strokeWidth="5" />
              <path d={`M${x - 19} 312H${x + 19}L${x + 31} 370H${x - 31}Z`} fill="url(#metal)" />
              <ellipse cx={x} cy="370" rx="31" ry="8" fill="#2a2c30" />
              <ellipse cx={x} cy="370" rx="26" ry="5.5" fill="#3a3b3c" />
            </g>
          ))}
        </svg>
        {SPOTS.map(({ x, number }, i) => (
          <img
            key={number}
            ref={(el) => void (beams.current[i] = el)}
            className="beam"
            src={BEAM}
            alt=""
            style={{ left: percent(x - 110), opacity: 0 }}
          />
        ))}
      </div>
      <div className="stage-labels">
        {SPOTS.map(({ x, number }, i) => (
          <div key={number} style={{ left: percent(x) }}>
            <b ref={(el) => void (labels.current[i] = el)}>Off</b>
            <span>{lights[lightAt[i]]?.name ?? 'Unused'}</span>
          </div>
        ))}
      </div>
    </section>
  )
}
