import { useEffect, useRef, useState } from 'react'
import type { Player } from '../audio/player'
import { CLICK_GAP, measureDelay, tapError, TAPS_NEEDED } from '../core/calibration'
import type { MidiInput } from '../midi/midiInput'
import { Dialog } from './Dialog'

interface Props {
  player: Player
  midi: MidiInput
  /** The correction in use, in seconds, or null if it was never measured. */
  current: number | null
  onSave(seconds: number): void
  onClose(): void
}

const describe = (sec: number) => {
  const ms = Math.round(Math.abs(sec) * 1000)
  return ms === 0 ? 'right on the click' : `${ms} ms ${sec > 0 ? 'after' : 'before'} the click`
}

export function TimingDialog({ player, midi, current, onSave, onClose }: Props) {
  const [running, setRunning] = useState(false)
  const [taps, setTaps] = useState(0)
  const [result, setResult] = useState<{ delay: number | null } | null>(null)
  const errors = useRef<number[]>([])

  useEffect(() => {
    if (!running) return
    errors.current = []
    const clicks = player.playClicks(TAPS_NEEDED + 6, CLICK_GAP)
    const finish = () => {
      setResult({ delay: measureDelay(errors.current) })
      setRunning(false)
    }
    const tap = (time: number) => {
      const at = player.rawClockAt(time)
      if (at < clicks.first - CLICK_GAP / 2) return
      errors.current.push(tapError(at, clicks.first))
      setTaps(errors.current.length)
      if (errors.current.length >= TAPS_NEEDED) finish()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab' || e.metaKey || e.ctrlKey) return
      e.preventDefault()
      if (!e.repeat) tap(e.timeStamp)
    }
    addEventListener('keydown', onKey, { capture: true })
    const stopMidi = midi.onMessage((message, _, time) => message.kind === 'key' && message.down && tap(time))
    clicks.ended.then(finish, () => {})
    return () => {
      removeEventListener('keydown', onKey, { capture: true })
      stopMidi()
      clicks.stop()
    }
  }, [running, player, midi])

  const start = () => {
    setTaps(0)
    setResult(null)
    setRunning(true)
  }

  return (
    <Dialog title="Timing check" onClose={onClose}>
      {running ? (
        <p>
          Tap along with the click: {taps} of {TAPS_NEEDED}
        </p>
      ) : result ? (
        <p>
          {result.delay === null
            ? 'Those taps were too few or too uneven to measure. Try again, tapping one key with every click.'
            : `Your taps land ${describe(result.delay)}. Use this to line recordings up with the music.`}
        </p>
      ) : (
        <>
          <p>
            Sound takes a moment to reach your ears, so recordings can come out late. Listen to the click and tap one key
            in time with it, on your controller or this keyboard.
          </p>
          <p className="dim">
            Use the speakers or headphones you’ll record with. Wired is best, because Bluetooth adds a delay.
          </p>
          <p className="dim">
            {current === null ? 'This computer hasn’t been checked yet.' : `In use now: taps land ${describe(current)}.`}
          </p>
        </>
      )}
      <div className="dialog-buttons">
        <button onClick={onClose}>{result?.delay != null ? 'Cancel' : 'Close'}</button>
        {!running && (
          <button className={result?.delay != null ? '' : 'primary'} onClick={start}>
            {result ? 'Try again' : 'Start'}
          </button>
        )}
        {result?.delay != null && (
          <button className="primary" onClick={() => onSave(result.delay!)}>
            Use this
          </button>
        )}
      </div>
    </Dialog>
  )
}
