import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Player } from '../audio/player'
import { clearFades, clearFlashes, type Selection } from '../core/clear'
import { copy, isEmpty, paste, type Clip } from '../core/clip'
import { countItems, deleteItems, NOTHING, setBrightness, type Edited, type Items } from '../core/edit'
import { exportShow } from '../core/exportShow'
import { formatTime } from '../core/format'
import { NO_HISTORY, redo, remember, undo } from '../core/history'
import { buildLanes, lightLevel } from '../core/lanes'
import { LiveInput } from '../core/live'
import { writeProject } from '../core/project'
import { quantize } from '../core/quantize'
import { smoothFades } from '../core/smooth'
import { addPass, Recorder } from '../core/recorder'
import { bpmToUs, PPQ, renameShow, secToTick, tickToSec, usToBpm, type LightSettings, type Marker, type Show } from '../core/show'
import { TapTempo } from '../core/tapTempo'
import { MidiInput } from '../midi/midiInput'
import { LightsDialog } from './LightsDialog'
import { MidiMonitor } from './MidiMonitor'
import { NOTE_NAMES, NoteIcon, type NoteLength } from './NoteIcon'
import { NumberField } from './NumberField'
import { openFiles, sortFiles, type Track } from './openFiles'
import { PickedPanel } from './PickedPanel'
import { QuantizePanel, type QuantizeSettings } from './QuantizePanel'
import { copyToSecondHalf, usesFirstHalf } from '../core/spread'
import { addMarker, changeMarker, deleteMarker, nearestBeat, sectionOf } from '../core/markers'
import { MarkerPanel } from './MarkerPanel'
import { SmoothPanel } from './SmoothPanel'
import { Stage, type StageHandle } from './Stage'
import {
  download,
  loadAutosave,
  loadCorrection,
  loadLights,
  storeAutosave,
  storeCorrection,
  storeLights,
} from './storage'
import { Timeline, type TimelineModel } from './timeline'
import { TimingDialog } from './TimingDialog'

const NOTE_LENGTHS: NoteLength[] = [4, 8, 16, 32]

function nameLights(lights: LightSettings[], picked: number[]) {
  const names = picked.map((i) => lights[i].name)
  if (names.length === lights.length) return 'All lights'
  return names.length > 2 ? `${names[0]} to ${names.at(-1)}` : names.join(' and ')
}

export function App() {
  const [player] = useState(() => new Player())
  const [midi] = useState(() => new MidiInput())
  const [tapper] = useState(() => new TapTempo())
  const midiState = useSyncExternalStore(midi.onState, midi.getState)
  const [restored] = useState(loadAutosave)
  const [show, setShow] = useState<Show | null>(restored?.show ?? null)
  const [defaultLights, setDefaultLights] = useState(loadLights)
  const [dialog, setDialog] = useState<'lights' | 'midi' | 'timing' | null>(null)
  const [live] = useState(() => new LiveInput())
  const [correction, setCorrection] = useState(loadCorrection)
  const [history, setHistory] = useState(NO_HISTORY)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [recording, setRecording] = useState(false)
  const [countIn, setCountIn] = useState(true)
  const counter = useRef<HTMLDivElement>(null)
  const recorder = useRef<Recorder>(null)
  /** Flashes and fades picked by clicking. A selected stretch of time is separate. */
  const [picked, setPicked] = useState<Items>(NOTHING)
  /** The marker being named or changed. */
  const [marker, setMarker] = useState<Marker | null>(null)
  const [naming, setNaming] = useState(false)
  /** An edit that's still being dragged. */
  const [preview, setPreview] = useState<Edited | null>(null)
  /** True while a brightness slider is moving or a name is being typed, so that it's all one undo step. */
  const adjusting = useRef(false)
  /** Offer to copy lights 1–4 to 5–8 after opening a show made for four lights. */
  const [offerCopy, setOfferCopy] = useState(restored?.fewerLights ?? false)
  const [clip, setClip] = useState<Clip | null>(null)
  /** Set while the quantize panel is open. */
  const [quantizing, setQuantizing] = useState<QuantizeSettings | null>(null)
  const [smoothing, setSmoothing] = useState(false)
  /** Percent. Remembered for next time. */
  const [smoothAmount, setSmoothAmount] = useState(40)
  /** Quantize and smooth show a preview, and nothing else can change until it's applied or cancelled. */
  const previewing = quantizing !== null || smoothing
  const stopPreview = () => {
    setQuantizing(null)
    setSmoothing(false)
  }
  /** True when there are changes that aren't in a project file yet. */
  const [unsaved, setUnsaved] = useState(restored?.unsaved ?? false)
  const [track, setTrack] = useState<Track | null>(null)
  const [playing, setPlaying] = useState(false)
  const [click, setClick] = useState(false)
  const [liningUp, setLiningUp] = useState(false)
  const [grid, setGrid] = useState<NoteLength>(8)
  const [triplet, setTriplet] = useState(false)
  const [message, setMessage] = useState(() =>
    restored
      ? `Picked up where you left off.${restored.show.mp3Name ? ` Add ${restored.show.mp3Name} to hear it.` : ''}`
      : '',
  )
  /** Shown while a slider is being ignored during a recording. */
  const [warning, setWarning] = useState('')
  const [dragOver, setDragOver] = useState(false)

  const picker = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const overview = useRef<HTMLCanvasElement>(null)
  const stage = useRef<StageHandle>(null)
  const clock = useRef<HTMLElement>(null)
  const timeline = useRef<Timeline>(null)

  const gridTicks = ((PPQ * 4) / grid) * (triplet ? 2 / 3 : 1)
  const quantized = useMemo(
    () =>
      show && quantizing
        ? quantize(show, selection, { gridTicks, strength: quantizing.strength / 100, ends: quantizing.ends })
        : null,
    [show, selection, quantizing, gridTicks],
  )
  const smoothed = useMemo(
    () => (show && smoothing ? smoothFades(show, picked.fades.length ? picked.fades : selection, smoothAmount / 100) : null),
    [show, smoothing, picked, selection, smoothAmount],
  )
  // While quantizing or smoothing, everything shows and plays the result, so it can be judged before it's applied.
  const shown = preview?.show ?? quantized?.show ?? smoothed?.show ?? show
  const lanes = useMemo(() => (shown ? buildLanes(shown) : []), [shown?.flashes, shown?.fades, shown?.lights])
  const range = useMemo(() => {
    if (!show) return { start: 0, end: 1 }
    const mp3End = track ? track.buffer.duration - show.mp3Offset : 0
    return {
      start: track ? Math.min(0, -show.mp3Offset) : 0,
      end: Math.max(1, tickToSec(show.endTick, show.tempoUs), mp3End),
    }
  }, [show, track])

  const model: TimelineModel = {
    show,
    editable: !recording && !previewing && !liningUp,
    picked: preview?.items ?? picked,
    lights: show?.lights ?? [],
    lanes,
    tempoUs: show?.tempoUs ?? 500_000,
    mp3Offset: show?.mp3Offset ?? 0,
    mp3Duration: track?.buffer.duration ?? 0,
    peaks: track?.peaks ?? null,
    range,
    gridTicks,
    liningUp,
    selection,
    marker,
    original: quantized && show ? show.flashes : null,
    originalFades: smoothed && smoothAmount > 0 ? smoothed.fades : null,
    sliderValue: live.sliderValue,
  }

  const seek = useCallback(
    (sec: number) => {
      // A stray click shouldn't cut a recording short.
      if (recorder.current) return
      player.seek(sec)
      timeline.current?.reveal(sec)
      timeline.current?.invalidate()
    },
    [player],
  )
  const edit = useCallback((change: (show: Show) => Show) => {
    setShow((s) => s && change(s))
    setUnsaved(true)
  }, [])
  const setOffset = useCallback(
    (sec: number) =>
      edit((s) => ({ ...s, mp3Offset: Math.round(Math.min(600, Math.max(-60, sec)) * 1000) / 1000 })),
    [edit],
  )
  const setBpm = (bpm: number) => edit((s) => ({ ...s, tempoUs: bpmToUs(bpm) }))

  const start = useCallback((options?: { countIn: boolean }) => {
    if (player.position() >= range.end - 0.01) seek(range.start)
    live.settle()
    player.play(options)
    timeline.current?.reveal(player.position())
    setPlaying(true)
  }, [live, player, range, seek])
  const toggle = useCallback(() => {
    if (!show) return
    if (player.playing) player.pause()
    else start()
  }, [player, show, start])

  // ---------- recording ----------

  const record = () => {
    if (!show || previewing) return
    if (recorder.current) return player.pause()
    setLiningUp(false)
    select(null)
    if (!player.playing) start({ countIn })
    live.settle()
    recorder.current = new Recorder(show, secToTick(player.position(), show.tempoUs))
    setRecording(true)
    setMessage('Recording. Play flashes on keys and fades on sliders.')
  }

  function finishPass() {
    const pass = recorder.current?.finish(tickAt(performance.now()))
    recorder.current = null
    setRecording(false)
    setWarning('')
    if (!pass || !show) return
    const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : what === 'flash' ? 'es' : 's'}`
    if (pass.flashes.length + pass.fades.length === 0) {
      return setMessage(['Nothing new was recorded.', ...pass.notes].join(' '))
    }
    setHistory((h) => remember(h, show, 'recording pass'))
    edit((s) => addPass(s, pass))
    setMessage(
      [
        `Recorded ${count(pass.flashes.length, 'flash')} and ${count(pass.fades.length, 'fade')}.`,
        ...pass.notes,
        correction === null ? 'If they came out late, use “Check timing” under MIDI.' : '',
      ].join(' '),
    )
  }

  const tickAt = (time: number) => secToTick(player.positionAt(time), show?.tempoUs ?? 500_000)

  function playKey(light: number, down: boolean, time: number) {
    live.key(light, down)
    recorder.current?.key(light, down, tickAt(time))
  }

  function playSlider(light: number, value: number, time: number) {
    const free = recorder.current?.slider(light, value, tickAt(time)) ?? true
    live.slider(light, value, free)
    setWarning(free || !show ? '' : `${show.lights[light].name} already has a fade here. Clear it first.`)
  }

  function releaseKeys() {
    for (const light of live.heldLights()) playKey(light, false, performance.now())
  }

  // ---------- changing the show ----------

  /** Selecting a stretch of time and picking single items replace each other. */
  const select = (next: Selection | null) => {
    setSelection(next)
    setPicked(NOTHING)
    setMarker(null)
    adjusting.current = false
  }
  const pick = (items: Items) => {
    setSelection(null)
    setPicked(items)
    setMarker(null)
    adjusting.current = false
  }

  function commit({ show: next, items, problem }: Edited, label: string) {
    setPreview(null)
    if (problem) return setMessage(problem)
    change(next, label)
    pick(items)
  }

  function deletePicked() {
    if (!show || !countItems(picked)) return
    change(deleteItems(show, picked), 'deleting')
    pick(NOTHING)
    setMessage('Deleted.')
  }

  function brighten(percent: number) {
    if (!show) return
    const result = setBrightness(show, picked.flashes, (percent / 100) * 127)
    if (adjusting.current) edit((s) => ({ ...s, flashes: result.show.flashes }))
    else change(result.show, 'changing brightness')
    adjusting.current = true
    setPicked(result.items)
  }

  /** Changes the lighting as one step that can be undone. */
  function change(next: Show, label: string) {
    if (!show) return
    setHistory((h) => remember(h, show, label))
    edit((s) => ({ ...s, flashes: next.flashes, fades: next.fades, markers: next.markers, endTick: next.endTick }))
  }

  // ---------- markers ----------

  function pickMarker(next: Marker) {
    if (!show || recorder.current) return
    seek(tickToSec(next.tick, show.tempoUs))
    if (previewing) return
    select(null)
    setNaming(false)
    setMarker(next)
  }

  function markHere() {
    if (!show || recorder.current || previewing) return
    const added = addMarker(show, nearestBeat(secToTick(player.position(), show.tempoUs)))
    if (added.isNew) change(added.show, 'adding a marker')
    select(null)
    setMarker(added.marker)
    setNaming(true)
    // Its first name is part of adding it.
    adjusting.current = added.isNew
  }

  function renameMarker(name: string) {
    const renamed = show && marker && changeMarker(show, marker, { name })
    if (!renamed) return
    if (adjusting.current) edit((s) => ({ ...s, markers: renamed.show.markers }))
    else change(renamed.show, 'renaming a marker')
    adjusting.current = true
    setMarker(renamed.marker)
  }

  function moveMarker(old: Marker, tick: number) {
    if (!show || tick === old.tick) return
    const moved = changeMarker(show, old, { tick })
    if (!moved) return setMessage('There’s already a marker there.')
    change(moved.show, 'moving a marker')
    select(null)
    setNaming(false)
    setMarker(moved.marker)
  }

  function removeMarker() {
    if (!show || !marker) return
    change(deleteMarker(show, marker), 'deleting a marker')
    select(null)
    setMessage(`Deleted the marker${marker.name ? ` “${marker.name}”` : ''}. The lights there haven’t changed.`)
  }

  function selectSection(from: Marker) {
    if (show) select(sectionOf(show, from, Math.ceil(secToTick(range.end, show.tempoUs))))
  }

  function jump(direction: 1 | -1) {
    if (!show) return
    const position = player.position()
    // Like a music player: while playing, going back returns to the start of this section first.
    const back = position - (player.playing ? 1 : 0.01)
    const at = (m: Marker) => tickToSec(m.tick, show.tempoUs)
    const next = direction > 0 ? show.markers.find((m) => at(m) > position + 0.01) : show.markers.findLast((m) => at(m) < back)
    if (next) seek(at(next))
    else if (direction < 0) seek(range.start)
  }

  function clear(what: 'flashes' | 'fades' | 'everything') {
    if (!show || !selection) return
    let next = show
    if (what !== 'fades') next = clearFlashes(next, selection)
    if (what !== 'flashes') next = clearFades(next, selection)
    change(next, `clearing ${what}`)
    select(null)
    setMessage(what === 'everything' ? 'Cleared the selection.' : `Cleared the ${what}.`)
  }

  function copySelection() {
    if (!show) return
    if (!selection) return setMessage('To copy, first drag across the lights to select a stretch of time.')
    const copied = copy(show, selection)
    if (isEmpty(copied)) return setMessage('There’s nothing to copy there.')
    setClip(copied)
    select(null)
    setMessage('Copied. Click a marker or the waveform where it should go, then paste.')
  }

  function place(from: Clip, at: number, label: string) {
    if (!show) return
    const result = paste(show, from, at)
    change(result.show, label)
    select(result.selection)
    timeline.current?.reveal(tickToSec(at, show.tempoUs))
  }

  function pasteClip() {
    if (!show || !clip) return
    const tick = secToTick(player.position(), show.tempoUs)
    // A marker might not be on the grid in use, such as triplets, so it comes first.
    const at = show.markers.find((m) => Math.abs(m.tick - tick) < 5)?.tick
    place(clip, at ?? Math.round(Math.max(0, Math.round(tick / gridTicks)) * gridTicks), 'pasting')
  }

  function repeat() {
    if (!show || !selection) return
    const copied = copy(show, selection)
    if (isEmpty(copied)) return setMessage('There’s nothing to repeat there.')
    place(copied, selection.to, 'repeating')
  }

  function applyQuantize() {
    if (!quantized?.count) return
    change(quantized.show, 'quantizing')
    pick(NOTHING)
    setSelection(selection)
    setQuantizing(null)
    setMessage(`Quantized ${quantized.count === 1 ? '1 flash' : `${quantized.count} flashes`}. Fades stay as played.`)
  }

  function startSmoothing() {
    if (!show || previewing) return
    if (show.fades.length === 0) return setMessage('There are no fades to smooth yet.')
    setLiningUp(false)
    setSmoothing(true)
  }

  function applySmoothing() {
    if (!smoothed?.count) return
    const { count } = smoothed
    change(smoothed.show, 'smoothing')
    setSmoothing(false)
    if (picked.fades.length) pick({ ...NOTHING, fades: smoothed.fades })
    setMessage(
      `Smoothed ${count === 1 ? '1 fade' : `${count} fades`}. Smooth again to try another amount, or use 0% to get back what you played.`,
    )
  }

  function startQuantize() {
    if (!show || previewing) return
    if (show.flashes.length === 0) return setMessage('There are no flashes to quantize yet.')
    setLiningUp(false)
    setQuantizing({ strength: 100, ends: true })
  }

  function step(direction: typeof undo | typeof redo) {
    if (!show || recorder.current || previewing) return
    const result = direction(history, show)
    if (!result) return
    setHistory(result.history)
    edit(() => result.show)
    select(null)
    setMessage(`${direction === undo ? 'Undid' : 'Redid'} ${result.label}.`)
  }

  // ---------- opening and saving ----------

  const mayReplace = () =>
    !unsaved || confirm(`Changes to “${show?.name}” haven’t been saved in a project file. Continue without saving them?`)

  async function open(list: Iterable<File>) {
    const files = [...list]
    if (files.length === 0 || recorder.current || previewing) return
    const sorted = sortFiles(files)
    if (!sorted) return setMessage('That file can’t be opened here. Choose a project, a MIDI file or an mp3.')
    if (sorted.showFile && !mayReplace()) return
    player.pause()
    setMessage('Opening…')
    try {
      const opened = await openFiles(sorted, { show, track }, defaultLights, player)
      const from = opened.track ? Math.min(0, -opened.show.mp3Offset) : 0
      setShow(opened.show)
      setTrack(opened.track)
      setMessage(opened.message)
      if (sorted.showFile) {
        setUnsaved(false)
        setHistory(NO_HISTORY)
        select(null)
        setOfferCopy(true)
      }
      if (!opened.track) setLiningUp(false)
      pendingView.current = { from, seconds: 16 }
      player.seek(from)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'That file couldn’t be opened.')
    }
  }

  function startOver() {
    if (!mayReplace()) return
    player.pause()
    player.setBuffer(null)
    player.seek(0)
    setShow(null)
    setTrack(null)
    setOfferCopy(false)
    setLiningUp(false)
    setUnsaved(false)
    setHistory(NO_HISTORY)
    select(null)
    setMessage('')
    storeAutosave(null)
  }

  function copyLights() {
    if (!show) return
    change(copyToSecondHalf(show), 'copying lights')
    select(null)
    setMessage('Lights 5–8 now do the same as 1–4. You can change them separately.')
  }

  function saveMidi() {
    if (!show) return
    download(`${show.name}.mid`, exportShow(show), 'audio/midi')
    setMessage(`Saved ${show.name}.mid for the rig. Save the project too, to keep the mp3 line-up.`)
  }

  function saveProject() {
    if (!show) return
    download(`${show.name}.lightshow.json`, writeProject(show), 'application/json')
    setUnsaved(false)
    setMessage(`Saved ${show.name}.lightshow.json. It doesn’t include the mp3, so keep that too.`)
  }

  function saveLights(lights: LightSettings[]) {
    setDialog(null)
    setDefaultLights(lights)
    storeLights(lights)
    if (show) edit((s) => ({ ...s, lights }))
    setMessage('Light settings saved.')
  }

  useEffect(() => {
    if (!show) return
    const save = () => storeAutosave(show, unsaved)
    const timer = setTimeout(save, 500)
    addEventListener('pagehide', save)
    return () => {
      clearTimeout(timer)
      removeEventListener('pagehide', save)
    }
  }, [show, unsaved])

  useEffect(() => void midi.connectIfAllowed(), [midi])

  const pendingView = useRef<{ from: number; seconds: number } | null>(null)

  // ---------- keeping the player and the canvas up to date ----------

  useEffect(() => {
    player.onStop = () => {
      latest.current.finishPass()
      live.settle()
      setPlaying(false)
      timeline.current?.invalidate()
    }
    return () => player.pause()
  }, [player, live])

  useEffect(() => {
    player.correction = correction ?? 0
  }, [player, correction])

  // Handlers that live outside React always call the newest version of these.
  const actions = {
    finishPass,
    playKey,
    playSlider,
    releaseKeys,
    record,
    step,
    clear,
    copySelection,
    pasteClip,
    repeat,
    startQuantize,
    startSmoothing,
    applyQuantize,
    select,
    pick,
    commit,
    deletePicked,
    pickMarker,
    moveMarker,
    removeMarker,
    selectSection,
    markHere,
    jump,
  }
  const latest = useRef(actions)
  latest.current = actions

  const dialogOpen = dialog !== null
  const lights = show?.lights
  useEffect(() => {
    if (!lights || dialogOpen) return
    const stopMessages = midi.onMessage((message, _, time) => {
      if (message.kind === 'other') return
      const control = message.kind === 'key' ? 'note' : 'cc'
      const light = lights.findIndex((l) => l.in[control] === message.number)
      if (light < 0) {
        const what = message.kind === 'key' ? 'key' : 'slider'
        if (!recorder.current) setMessage(`That ${what} isn’t paired with a light yet. Use “Learn” under Lights.`)
      } else if (message.kind === 'key') latest.current.playKey(light, message.down, time)
      else latest.current.playSlider(light, message.value, time)
    })
    // Don't leave a light on if its key can't be heard coming up.
    const release = () => latest.current.releaseKeys()
    const stopState = midi.onState(release)
    addEventListener('blur', release)
    return () => {
      stopMessages()
      stopState()
      removeEventListener('blur', release)
      release()
    }
  }, [midi, lights, dialogOpen])

  useEffect(() => {
    if (!show) return
    player.setBuffer(track?.buffer ?? null)
    player.setTiming({ tempoUs: show.tempoUs, mp3Offset: show.mp3Offset, end: range.end })
  }, [player, show, track, range])

  useEffect(() => player.setClick(click), [player, click])

  const hasShow = show !== null
  useEffect(() => {
    if (!hasShow || !canvas.current || !overview.current) return
    const t = new Timeline(canvas.current, overview.current, model, {
      seek: (sec) => {
        seek(sec)
        // Moving on from a marker lets go of it, so Delete can't remove one that's out of sight.
        setMarker(null)
      },
      offset: setOffset,
      select: (s) => !recorder.current && latest.current.select(s),
      pick: (items) => latest.current.pick(items),
      preview: setPreview,
      commit: (edited, label) => latest.current.commit(edited, label),
      pickMarker: (m) => latest.current.pickMarker(m),
      moveMarker: (m, tick) => latest.current.moveMarker(m, tick),
      selectSection: (m) => latest.current.selectSection(m),
    })
    timeline.current = t
    return () => {
      t.destroy()
      timeline.current = null
    }
    // The model is kept current by the effect below.
  }, [hasShow, seek, setOffset])

  useEffect(() => live.onChange(() => timeline.current?.invalidate()), [live])

  useEffect(() => {
    timeline.current?.setModel(model)
    if (pendingView.current) {
      timeline.current?.show(pendingView.current.from, pendingView.current.seconds)
      pendingView.current = null
    }
  })

  const tempoUs = show?.tempoUs
  useEffect(() => {
    if (!tempoUs) return
    let frame = 0
    const draw = () => {
      const position = player.position()
      const tick = secToTick(position, tempoUs)
      stage.current?.setLevels(lanes.map((lane, i) => Math.max(lightLevel(lane, tick), live.level(i))))
      recorder.current?.advance(tick)
      timeline.current?.draw(position, player.playing, recorder.current)
      const count = String(player.count() ?? '')
      if (counter.current && counter.current.textContent !== count) counter.current.textContent = count
      const text = formatTime(position)
      if (clock.current && clock.current.textContent !== text) clock.current.textContent = text
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [player, live, lanes, tempoUs])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!show || dialogOpen || e.target instanceof HTMLInputElement) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        return latest.current.step(e.shiftKey ? redo : undo)
      }
      const busy = recorder.current !== null || previewing
      if (e.metaKey || e.ctrlKey) {
        const commands: Record<string, () => void> = {
          a: () =>
            latest.current.select({
              from: 0,
              to: Math.ceil(secToTick(range.end, show.tempoUs)),
              lights: show.lights.map((_, i) => i),
            }),
          c: () => latest.current.copySelection(),
          v: () => latest.current.pasteClip(),
          d: () => latest.current.repeat(),
        }
        const command = commands[e.key.toLowerCase()]
        if (!command || e.shiftKey || e.altKey) return
        e.preventDefault()
        if (!busy) command()
        return
      }
      if (e.altKey) return
      const light = Number(/^Digit([1-9])$/.exec(e.code)?.[1]) - 1
      if (light >= 0 && light < show.lights.length) {
        e.preventDefault()
        if (!e.repeat) latest.current.playKey(light, true, e.timeStamp)
        return
      }
      const beat = tickToSec(PPQ, show.tempoUs)
      const move = (sec: number) => seek(Math.max(range.start, Math.min(range.end, sec)))
      const remove = () => {
        if (busy) return
        latest.current.deletePicked()
        latest.current.removeMarker()
        latest.current.clear('everything')
      }
      const actions: Record<string, () => void> = {
        ' ': toggle,
        r: () => latest.current.record(),
        q: () => !busy && latest.current.startQuantize(),
        s: () => !busy && latest.current.startSmoothing(),
        Escape: () => (previewing ? stopPreview() : latest.current.select(null)),
        Delete: remove,
        Backspace: remove,
        Home: () => move(range.start),
        End: () => move(range.end),
        m: () => latest.current.markHere(),
        ArrowLeft: () => (e.shiftKey ? latest.current.jump(-1) : move(player.position() - beat)),
        ArrowRight: () => (e.shiftKey ? latest.current.jump(1) : move(player.position() + beat)),
        '=': () => timeline.current?.zoom(1.5),
        '+': () => timeline.current?.zoom(1.5),
        '-': () => timeline.current?.zoom(1 / 1.5),
      }
      if (!actions[e.key]) return
      e.preventDefault()
      if (!e.repeat || e.key.startsWith('Arrow')) actions[e.key]()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      const light = Number(/^Digit([1-9])$/.exec(e.code)?.[1]) - 1
      if (live.isHeld(light)) latest.current.playKey(light, false, e.timeStamp)
    }
    addEventListener('keydown', onKey)
    addEventListener('keyup', onKeyUp)
    return () => {
      removeEventListener('keydown', onKey)
      removeEventListener('keyup', onKeyUp)
    }
  }, [player, live, range, seek, show, toggle, dialogOpen, previewing])

  // ---------- page ----------

  const busy = recording || previewing
  const choose = () => picker.current?.click()
  const rename = (name: string) => {
    if (show && name.trim() && name.trim() !== show.name) edit((s) => renameShow(s, name.trim()))
  }
  const nudge = (ms: number) => setOffset((show?.mp3Offset ?? 0) + ms / 1000)
  const view = (sec: number, seconds: number) => {
    timeline.current?.show(sec, seconds)
    player.seek(sec)
  }

  return (
    <div
      className={`app${dragOver ? ' drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        void open(e.dataTransfer.files)
      }}
    >
      <input
        ref={picker}
        type="file"
        hidden
        multiple
        accept=".mid,.midi,.json,audio/*,.mp3"
        onChange={(e) => {
          void open([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      <header>
        {show ? (
          <h1>
            <input
              key={show.name}
              aria-label="Show name"
              disabled={busy}
              defaultValue={show.name}
              onBlur={(e) => {
                rename(e.target.value)
                if (!e.target.value.trim()) e.target.value = show.name
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          </h1>
        ) : (
          <h1>Light show editor</h1>
        )}
        {show && <span className="dim file">{track?.name ?? 'No mp3 yet'}</span>}
        <fieldset className="group end" disabled={busy}>
          {show && <button onClick={startOver}>New</button>}
          {show && (
            <button className={track ? '' : 'primary'} onClick={choose}>
              {track ? 'Open' : 'Add mp3'}
            </button>
          )}
          <button onClick={() => setDialog('lights')}>Lights</button>
          <button onClick={() => setDialog('midi')}>
            <i className={`dot${midiState.status === 'on' && midiState.devices.length ? ' on' : ''}`} />
            MIDI
          </button>
          {show && <button onClick={saveProject}>Save project</button>}
          {show && (
            <button className={track ? 'primary' : ''} onClick={saveMidi}>
              Save MIDI
            </button>
          )}
        </fieldset>
      </header>

      {dialog === 'lights' && (
        <LightsDialog
          lights={show?.lights ?? defaultLights}
          show={show}
          midi={midi}
          midiState={midiState}
          onSave={saveLights}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'midi' && (
        <MidiMonitor midi={midi} state={midiState} onTiming={() => setDialog('timing')} onClose={() => setDialog(null)} />
      )}
      {dialog === 'timing' && (
        <TimingDialog
          player={player}
          midi={midi}
          current={correction}
          onSave={(seconds) => {
            setCorrection(seconds)
            storeCorrection(seconds)
            setDialog(null)
            setMessage('Timing saved for this computer.')
          }}
          onClose={() => setDialog(null)}
        />
      )}

      <div className="stage-area">
        <Stage ref={stage} lights={show?.lights ?? defaultLights} />
        <div ref={counter} className="count" aria-hidden="true" />
      </div>

      {!show ? (
        <main className="welcome">
          <h2>Open a show and its song</h2>
          <p>
            Choose a project or MIDI file together with its mp3, or drop them anywhere on this page. To start a new show,
            choose just an mp3. Everything stays on your computer.
          </p>
          <button className="primary" onClick={choose}>
            Choose files
          </button>
          <p role="status">{message}</p>
        </main>
      ) : (
        <main className="editor">
          <div className="controls">
            <button
              className="play rewind"
              onClick={() => seek(range.start)}
              disabled={recording}
              aria-label="Back to the start"
              title="Back to the start (Home)"
            >
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
                <path d="M5 4h3v16H5zM20 4v16L9 12z" />
              </svg>
            </button>
            <button className="play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
              <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
                <path d={playing ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 3.5v17l14-8.5z'} />
              </svg>
            </button>
            <button className="play record" onClick={record} disabled={previewing} aria-label={recording ? 'Stop recording' : 'Record'} title="Record (R)">
              <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
                {recording ? <rect x="5" y="5" width="14" height="14" rx="2" /> : <circle cx="12" cy="12" r="8" />}
              </svg>
            </button>
            <div className="time">
              <b ref={clock}>0:00.00</b> <span className="dim">of {formatTime(range.end, 0)}</span>
            </div>
            <fieldset className="group" disabled={recording}>
              <div className="stepper">
                <button aria-label="Slower" onClick={() => setBpm(usToBpm(show.tempoUs) - 0.1)}>
                  −
                </button>
                <NoteIcon length={4} />=
                <NumberField label="Tempo" value={usToBpm(show.tempoUs)} decimals={2} onChange={setBpm} />
                <button aria-label="Faster" onClick={() => setBpm(usToBpm(show.tempoUs) + 0.1)}>
                  +
                </button>
              </div>
              <button
                title="Tap along with the beat"
                onClick={(e) => {
                  const bpm = tapper.tap(e.timeStamp)
                  if (bpm) setBpm(bpm)
                }}
              >
                Tap
              </button>
            </fieldset>
            <button aria-pressed={click} onClick={() => setClick(!click)}>
              Click
            </button>
            <button
              aria-pressed={countIn}
              disabled={recording}
              title="Play four clicks before recording starts"
              onClick={() => setCountIn(!countIn)}
            >
              Count-in
            </button>
            <button aria-pressed={liningUp} disabled={!track || busy} onClick={() => setLiningUp(!liningUp)}>
              Line up mp3
            </button>
            <div className="group end">
              <span className="dim">Grid</span>
              <div className="segments">
                {NOTE_LENGTHS.map((n) => (
                  <button key={n} aria-label={NOTE_NAMES[n]} title={NOTE_NAMES[n]} aria-pressed={n === grid} onClick={() => setGrid(n)}>
                    <NoteIcon length={n} />
                  </button>
                ))}
              </div>
              <button aria-pressed={triplet} onClick={() => setTriplet(!triplet)}>
                Triplet
              </button>
            </div>
          </div>

          {liningUp && track && (
            <div className="controls line-up">
              <div className="group">
                <span>First beat is at</span>
                <NumberField label="First beat, in seconds into the mp3" value={show.mp3Offset} decimals={3} onChange={setOffset} />
                <span>s in the mp3</span>
              </div>
              <div className="group">
                <span className="dim">Move mp3</span>
                <button onClick={() => nudge(10)}>10 ms earlier</button>
                <button onClick={() => nudge(1)}>1 ms earlier</button>
                <button onClick={() => nudge(-1)}>1 ms later</button>
                <button onClick={() => nudge(-10)}>10 ms later</button>
              </div>
              <button onClick={() => setOffset(track.music.start)}>Guess again</button>
              <div className="group end">
                <button onClick={() => view(range.start, 6)}>See the start</button>
                <button onClick={() => view(Math.max(range.start, track.music.end - show.mp3Offset - 12), 6)}>
                  See the end
                </button>
              </div>
            </div>
          )}

          {offerCopy && !busy && !liningUp && usesFirstHalf(show) && (
            <div className="group line-up">
              <span>This show only uses lights 1–4.</span>
              <div className="group end">
                <button onClick={() => setOfferCopy(false)}>Leave 5–8 off</button>
                <button className="primary" onClick={copyLights}>
                  Copy 1–4 to 5–8
                </button>
              </div>
            </div>
          )}

          <canvas ref={overview} className="overview" aria-label="Whole song" />
          <div className="timeline-area">
            <canvas ref={canvas} className="timeline" aria-label="Timeline" />
            <button className="add-marker" title="Mark this place in the song (M)" disabled={busy} onClick={markHere}>
              + Marker
            </button>
          </div>
          <div className="status">
            {quantizing && quantized ? (
              <QuantizePanel
                settings={quantizing}
                result={quantized}
                grid={grid}
                triplet={triplet}
                onChange={setQuantizing}
                onApply={applyQuantize}
                onCancel={stopPreview}
              />
            ) : smoothed ? (
              <SmoothPanel
                amount={smoothAmount}
                count={smoothed.count}
                onChange={setSmoothAmount}
                onApply={applySmoothing}
                onCancel={stopPreview}
              />
            ) : (
              <>
                {selection ? (
                  <>
                    <span>
                      {nameLights(show.lights, selection.lights)}, {formatTime(tickToSec(selection.from, show.tempoUs))} to{' '}
                      {formatTime(tickToSec(selection.to, show.tempoUs))}
                    </span>
                    <button onClick={copySelection}>Copy</button>
                    <button onClick={repeat}>Repeat</button>
                    <button onClick={() => clear('fades')}>Clear fades</button>
                    <button onClick={() => clear('flashes')}>Clear flashes</button>
                  </>
                ) : marker ? (
                  <MarkerPanel
                    marker={marker}
                    naming={naming}
                    onRename={renameMarker}
                    onDoneNaming={() => {
                      setNaming(false)
                      adjusting.current = false
                    }}
                    onSelect={() => selectSection(marker)}
                    onDelete={removeMarker}
                  />
                ) : countItems(picked) > 0 ? (
                  <PickedPanel
                    items={preview?.items ?? picked}
                    problem={preview?.problem}
                    lights={show.lights}
                    tempoUs={show.tempoUs}
                    onBrightness={brighten}
                    onBrightnessDone={() => (adjusting.current = false)}
                    onDelete={deletePicked}
                  />
                ) : (
                  <p role="status" className={warning ? 'warning' : ''}>
                    {warning
                      ? warning
                      : liningUp
                        ? 'Turn on the click and drag the waveform until the music lands on it. If the start fits but the end drifts, adjust the tempo.'
                        : message}
                  </p>
                )}
                <fieldset className="group end" disabled={recording}>
                  <button title="Paste at the playhead" disabled={!clip} onClick={pasteClip}>
                    Paste
                  </button>
                  <button title="Snap flashes to the grid (Q)" onClick={startQuantize}>
                    Quantize
                  </button>
                  <button title="Smooth fades (S)" onClick={startSmoothing}>
                    Smooth
                  </button>
                  <button disabled={!history.past.length} title={history.past.at(-1)?.label} onClick={() => step(undo)}>
                    Undo
                  </button>
                  <button disabled={!history.future.length} title={history.future.at(-1)?.label} onClick={() => step(redo)}>
                    Redo
                  </button>
                </fieldset>
              </>
            )}
            <div className="group">
              <button aria-label="Zoom out" title="Zoom out" onClick={() => timeline.current?.zoom(1 / 1.5)}>
                −
              </button>
              <button aria-label="Zoom in" title="Zoom in" onClick={() => timeline.current?.zoom(1.5)}>
                +
              </button>
            </div>
          </div>
        </main>
      )}
    </div>
  )
}
