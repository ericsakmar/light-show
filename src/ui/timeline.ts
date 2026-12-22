import { isSelected, type Selection } from '../core/clear'
import {
  addFlash,
  countItems,
  moveItems,
  NOTHING,
  replaceFade,
  resizeFlash,
  roomFor,
  type Edited,
  type Items,
} from '../core/edit'
import { nearestBeat } from '../core/markers'
import { formatTime } from '../core/format'
import { fadeLevel, lastAtOrBefore, type Lane } from '../core/lanes'
import { PPQ, secToTick, tickToSec, type Fade, type Flash, type LightSettings, type Marker, type Show } from '../core/show'
import { addHandle, handlesOf, moveHandle, stretchFade, type Handle } from '../core/shape'
import type { Peaks } from '../core/waveform'

export interface TimelineModel {
  /** The show as it is, without any edit that's still being dragged. */
  show: Show | null
  /** False while recording or quantizing. */
  editable: boolean
  picked: Items
  lights: LightSettings[]
  lanes: Lane[]
  tempoUs: number
  mp3Offset: number
  mp3Duration: number
  peaks: Peaks | null
  /** Show time covered by the lights and the mp3 together, in seconds. */
  range: { start: number; end: number }
  gridTicks: number
  liningUp: boolean
  selection: Selection | null
  marker: Marker | null
  /** While quantizing, the flashes as they were played. */
  original: Flash[] | null
  /** While smoothing, the fades as they were played. */
  originalFades: Fade[] | null
  /** Where a light's slider was last seen, 0–127, or null if it hasn't moved yet. */
  sliderValue(light: number): number | null
}

/** A pass being recorded. */
export interface LivePass {
  lanes: Lane[]
}

export interface TimelineEvents {
  seek(sec: number): void
  offset(sec: number): void
  select(selection: Selection | null): void
  pick(items: Items): void
  /** Show an edit while it's being dragged, or null to drop it. */
  preview(edited: Edited | null): void
  commit(edited: Edited, label: string): void
  pickMarker(marker: Marker): void
  moveMarker(marker: Marker, tick: number): void
  selectSection(marker: Marker): void
}

const COLORS = {
  panel: '#212327',
  well: '#16171a',
  leadIn: '#1c1e21',
  grid: '#292c31',
  beat: '#41454d',
  text: '#eceae6',
  dim: '#bdbbb6',
  wave: '#9aa3b2',
  lit: '#ffc46b',
  unlit: '#5a4a30',
  marker: '#3f434b',
  held: '#94703a',
  accent: '#63b5a7',
  record: '#ff5a4f',
}
const FONT = '500 14px Barlow, system-ui, sans-serif'
const FONT_BOLD = '600 17px Barlow, system-ui, sans-serif'
const LABELS = 150
const RULER = 26
/** Above the ruler, once there are markers. */
const STRIP = 24
const WAVE = 56
const GAP = 4
/** The least height for a light's row. If they don't all fit, the rows scroll. */
const ROW = 44
/** The height of a row while its fade is being edited. */
const TALL_ROW = 120
const SCROLLBAR = 12
/** How close to the edge a drag has to get before the rows scroll, and how far they go each frame. */
const EDGE = 14
const EDGE_STEP = 7
const MAX_ZOOM = 1500
/** How close the pointer has to be to grab something, in pixels. */
const REACH = 8
/** Handles closer together than this are hidden until the user zooms in. */
const HANDLE_GAP = 9
const SHORTEST_FLASH = 20
const FADE_SPACING = 0.015
const same = (x: number) => x

type Point = Pick<PointerEvent, 'offsetX' | 'offsetY' | 'altKey'>

type Hit =
  | { kind: 'flash'; flash: Flash; edge: 'start' | 'end' | null }
  | { kind: 'handle'; fade: Fade; n: number }
  | { kind: 'line'; fade: Fade }
  | { kind: 'edge'; fade: Fade; edge: 'start' | 'end' }
  | { kind: 'fade'; fade: Fade }

/** Draws the timeline and the overview, and turns pointer movements into edits. */
export class Timeline {
  private g: CanvasRenderingContext2D
  private og: CanvasRenderingContext2D
  private overviewCache = document.createElement('canvas')
  private overviewStale = true
  private width = 0
  private height = 0
  private overviewWidth = 0
  private overviewHeight = 0
  /** Show time at the left edge, and pixels per second. */
  private left = 0
  private zoomLevel = 60
  private following = true
  private stale = true
  /** The handles of the fade being reshaped, and which one is held. */
  private reshaping: { handles: Handle[]; n: number } | null = null
  /** How far down the rows are scrolled, in pixels. */
  private down = 0
  /** A drag that scrolls the rows when it reaches their top or bottom edge. `at` is null until the pointer moves. */
  private edgeDrag: { move: (e: Point) => void; at: Point | null } | null = null
  /** The light whose row is taller, because its fade is being edited. It never changes during a drag. */
  private tall: number | null = null
  private holding = false
  /** A marker being dragged, and where to. */
  private moving: { marker: Marker; tick: number } | null = null
  private handleCache = new WeakMap<Fade, Handle[]>()
  private abort = new AbortController()
  private observer: ResizeObserver

  constructor(
    private canvas: HTMLCanvasElement,
    private overview: HTMLCanvasElement,
    private model: TimelineModel,
    private events: TimelineEvents,
  ) {
    this.g = canvas.getContext('2d')!
    this.og = overview.getContext('2d')!
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
    this.observer.observe(overview)
    this.resize()
    this.listen()
    void document.fonts.ready.then(() => (this.stale = true))
  }

  destroy() {
    this.abort.abort()
    this.observer.disconnect()
  }

  setModel(model: TimelineModel) {
    this.model = model
    this.stale = this.overviewStale = true
    const { flashes, fades } = model.picked
    if (!this.holding) {
      const tall = fades.length === 1 && flashes.length === 0 ? fades[0].light : null
      const changed = tall !== this.tall
      this.tall = tall
      if (tall !== null && changed) this.revealRow(tall)
    }
    this.scrollRows(0)
  }

  /** Show `seconds` of the song, starting at `from`. */
  show(from: number, seconds: number) {
    this.zoomLevel = this.clampZoom(this.laneWidth / seconds)
    this.scrollTo(from)
    this.following = true
  }

  zoom(factor: number, atX = LABELS + this.laneWidth / 2) {
    const sec = this.toSec(atX)
    this.zoomLevel = this.clampZoom(this.zoomLevel * factor)
    this.scrollTo(sec - (atX - LABELS) / this.zoomLevel)
  }

  /** Bring a time into view, and keep following from there. */
  reveal(sec: number) {
    this.following = true
    const x = this.toX(sec)
    if (x < LABELS || x > this.width) this.scrollTo(sec - (this.laneWidth / this.zoomLevel) * 0.1)
  }

  draw(position: number, playing: boolean, pass: LivePass | null) {
    this.scrollAtEdge()
    if (playing && this.following) {
      const x = this.toX(position)
      if (x > LABELS + this.laneWidth * 0.92 || x < LABELS) {
        this.scrollTo(position - (this.laneWidth / this.zoomLevel) * 0.08)
      }
    }
    if (!playing && !this.stale) return
    this.stale = false
    if (this.width === 0) return
    this.drawTimeline(position, pass)
    this.drawOverview(position)
  }

  invalidate() {
    this.stale = true
  }

  // ---------- geometry ----------

  private get laneWidth() {
    return Math.max(1, this.width - LABELS)
  }
  private toX = (sec: number) => LABELS + (sec - this.left) * this.zoomLevel
  private toSec = (x: number) => this.left + (x - LABELS) / this.zoomLevel
  /** The bottom of the ruler. */
  private get ruler() {
    return RULER + (this.model.show?.markers.length ? STRIP : 0)
  }
  private get lanesTop() {
    return this.ruler + WAVE + GAP
  }
  private get rowsHeight() {
    return Math.max(1, this.height - this.lanesTop)
  }
  /** Row heights, including the gap below: the one being edited, and the rest. */
  private rowSizes() {
    const count = Math.max(1, this.model.lanes.length)
    const even = Math.max(ROW, this.rowsHeight / count)
    if (this.tall === null || even >= TALL_ROW) return { tall: even, other: even, total: even * count }
    const other = Math.max(ROW, (this.rowsHeight - TALL_ROW) / Math.max(1, count - 1))
    return { tall: TALL_ROW, other, total: TALL_ROW + other * (count - 1) }
  }
  /** Where a light's row is now, which can be above or below the part in view. */
  private row(lane: number) {
    const { tall, other } = this.rowSizes()
    const extra = this.tall !== null && lane > this.tall ? tall - other : 0
    return { top: this.lanesTop + lane * other + extra - this.down, height: lane === this.tall ? tall : other }
  }
  private get canScrollRows() {
    return this.rowSizes().total > this.rowsHeight + 0.5
  }
  private scrollRows(by: number) {
    const down = Math.max(0, Math.min(this.rowSizes().total - this.rowsHeight, this.down + by))
    if (down === this.down) return false
    this.down = down
    this.stale = true
    return true
  }
  private revealRow(lane: number) {
    const { top, height } = this.row(lane)
    if (top < this.lanesTop) this.scrollRows(top - this.lanesTop)
    else if (top + height > this.height) this.scrollRows(Math.min(top + height - this.height, top - this.lanesTop))
  }
  private scrollAtEdge() {
    if (!this.edgeDrag?.at) return
    const { move, at } = this.edgeDrag
    const by = at.offsetY > this.height - EDGE ? EDGE_STEP : at.offsetY < this.lanesTop + EDGE ? -EDGE_STEP : 0
    if (by && this.scrollRows(by)) move(at)
  }
  private scrollThumb() {
    const share = this.rowsHeight / this.rowSizes().total
    return { top: this.lanesTop + this.down * share, height: this.rowsHeight * share - GAP }
  }
  /** The part of a row that shows brightness, from 0 at the bottom to full at the top. */
  private levels(lane: number) {
    const { top, height } = this.row(lane)
    return { top: top + 4, height: height - GAP - 8 }
  }

  private overScrollbar(e: PointerEvent) {
    return e.offsetX > this.width - SCROLLBAR && e.offsetY >= this.lanesTop && this.canScrollRows
  }

  private laneAt(y: number): number | null {
    if (y < this.lanesTop) return null
    const lane = this.model.lanes.findIndex((_, i) => y < this.row(i).top + this.row(i).height)
    return lane < 0 ? null : lane
  }
  private withinLanes = (x: number) => Math.max(LABELS, Math.min(this.width, x))

  private clampZoom(zoom: number) {
    const { start, end } = this.model.range
    const whole = this.laneWidth / Math.max(1, end - start)
    return Math.min(MAX_ZOOM, Math.max(whole, zoom))
  }

  private scrollTo(sec: number) {
    const { start, end } = this.model.range
    this.left = Math.max(start, Math.min(sec, end - this.laneWidth / this.zoomLevel))
    this.stale = true
  }

  private resize() {
    const ratio = devicePixelRatio || 1
    for (const c of [this.canvas, this.overview]) {
      c.width = Math.round(c.clientWidth * ratio)
      c.height = Math.round(c.clientHeight * ratio)
      c.getContext('2d')!.setTransform(ratio, 0, 0, ratio, 0, 0)
    }
    this.width = this.canvas.clientWidth
    this.height = this.canvas.clientHeight
    this.overviewWidth = this.overview.clientWidth
    this.overviewHeight = this.overview.clientHeight
    this.scrollRows(0)
    this.stale = this.overviewStale = true
  }

  // ---------- pointer ----------

  private listen() {
    const { signal } = this.abort
    const inWave = (e: PointerEvent) => e.offsetY >= this.ruler && e.offsetY < this.ruler + WAVE
    let drag: ((e: Point) => void) | null = null
    let release: (() => void) | null = null

    this.canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0) return
        const lane = this.laneAt(e.offsetY)
        if (this.overScrollbar(e)) {
          this.canvas.setPointerCapture(e.pointerId)
          let last = e.offsetY
          drag = (m) => {
            this.scrollRows(((m.offsetY - last) * this.rowSizes().total) / this.rowsHeight)
            last = m.offsetY
          }
          return
        }
        if (e.offsetX < LABELS) {
          const { end } = this.model.range
          if (lane !== null) {
            this.events.select({ from: 0, to: Math.ceil(secToTick(end, this.model.tempoUs)), lights: [lane] })
          }
          return
        }
        this.canvas.setPointerCapture(e.pointerId)
        if (this.model.liningUp && this.model.peaks && inWave(e)) {
          const from = { x: e.offsetX, offset: this.model.mp3Offset }
          drag = (m) => this.events.offset(from.offset - (m.offsetX - from.x) / this.zoomLevel)
        } else if (this.markerAt(e.offsetX, e.offsetY)) {
          const marker = this.markerAt(e.offsetX, e.offsetY)!
          const from = e.offsetX
          drag = (m) => {
            if (!this.model.editable || (!this.moving && Math.abs(m.offsetX - from) < 5)) return
            const tick = marker.tick + this.toTick(m.offsetX) - this.toTick(from)
            this.moving = { marker, tick: m.altKey ? Math.max(0, Math.round(tick)) : nearestBeat(tick) }
            this.stale = true
          }
          release = () => {
            if (this.moving) this.events.moveMarker(marker, this.moving.tick)
            else this.events.pickMarker(marker)
          }
        } else if (lane === null) {
          drag = (m) => this.seekTo(this.toSec(this.withinLanes(m.offsetX)))
          drag(e)
        } else {
          const hit = this.model.editable ? this.hit(e.offsetX, e.offsetY, lane) : null
          // Shift always selects, so a stretch can start on top of something.
          const gesture = hit && !e.shiftKey ? this.startEdit(e, hit, lane) : null
          if (gesture) {
            this.holding = true
            drag = gesture.drag
            release = gesture.release
            if (gesture.changesRow) this.edgeDrag = { move: gesture.drag, at: null }
            return
          }
          // A click picks what's there, or moves the playhead if nothing is. A drag selects a stretch of time on one or more lights.
          if (!e.shiftKey) this.events.select(null)
          const from = e.offsetX
          let selecting = false
          drag = (m) => {
            if (!selecting && Math.abs(m.offsetX - from) < 5) return
            selecting = true
            const other = this.laneAt(Math.max(this.lanesTop, Math.min(this.height - 1, m.offsetY))) ?? lane
            // Snap to the grid, so that copies and repeats stay in time. Alt selects freely.
            const step = m.altKey ? 1 : this.model.gridTicks
            const [a, b] = [from, this.withinLanes(m.offsetX)]
              .map((x) => Math.max(0, secToTick(this.toSec(x), this.model.tempoUs) / step))
              .sort((a, b) => a - b)
            const ticks = [Math.round(a) * step, Math.round(b) * step]
            if (ticks[0] === ticks[1]) {
              ticks[0] = Math.floor(a) * step
              ticks[1] = Math.ceil(b) * step
            }
            const first = Math.min(lane, other)
            const count = Math.abs(lane - other) + 1
            this.edgeDrag = { move: drag!, at: m }
            this.events.select(
              ticks[0] === ticks[1]
                ? null
                : { from: ticks[0], to: ticks[1], lights: Array.from({ length: count }, (_, i) => first + i) },
            )
          }
          release = () => {
            if (selecting) return
            if (hit?.kind === 'flash') this.pickFlash(hit.flash, e.shiftKey)
            else if (hit) this.events.pick({ flashes: [], fades: [hit.fade] })
            else this.seekTo(this.toSec(from))
          }
        }
      },
      { signal },
    )
    this.canvas.addEventListener(
      'pointermove',
      (e) => {
        if (drag) {
          if (this.edgeDrag) this.edgeDrag.at = e
          return drag(e)
        }
        if (this.overScrollbar(e)) return void (this.canvas.style.cursor = 'default')
        const movable = this.model.liningUp && this.model.peaks && inWave(e)
        const onLabel = e.offsetX < LABELS
        const pointing = onLabel && this.laneAt(e.offsetY) !== null
        this.canvas.style.cursor = pointing
          ? 'pointer'
          : onLabel
            ? 'default'
            : movable
              ? 'ew-resize'
              : this.markerAt(e.offsetX, e.offsetY)
                ? 'pointer'
                : this.cursorAt(e.offsetX, e.offsetY)
      },
      { signal },
    )
    for (const type of ['pointerup', 'pointercancel'] as const) {
      this.canvas.addEventListener(
        type,
        () => {
          if (type === 'pointerup') release?.()
          else if (this.model.editable) this.events.preview(null)
          this.reshaping = this.moving = null
          this.stale = true
          this.holding = false
          this.edgeDrag = null
          drag = release = null
        },
        { signal },
      )
    }
    this.canvas.addEventListener(
      'dblclick',
      (e) => {
        const { show, editable, gridTicks } = this.model
        const marker = this.markerAt(e.offsetX, e.offsetY)
        if (marker && editable) return this.events.selectSection(marker)
        const lane = this.laneAt(e.offsetY)
        if (!show || !editable || lane === null || e.offsetX < LABELS || this.hit(e.offsetX, e.offsetY, lane)) return
        const added = addFlash(show, lane, this.toTick(e.offsetX), gridTicks)
        if (added) this.events.commit(added, 'adding a flash')
      },
      { signal },
    )
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        if (e.ctrlKey || e.metaKey) {
          this.zoom(Math.exp(-e.deltaY * 0.006), Math.max(LABELS, e.offsetX))
        } else if (e.offsetY >= this.lanesTop && this.canScrollRows && !e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
          this.scrollRows(e.deltaY)
        } else {
          const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
          this.following = false
          this.scrollTo(this.left + delta / this.zoomLevel)
        }
      },
      { signal, passive: false },
    )

    let dragging = false
    const jump = (e: PointerEvent) => {
      const { start, end } = this.model.range
      const share = Math.max(0, Math.min(1, e.offsetX / this.overviewWidth))
      let sec = start + share * (end - start)
      // Clicking right by a marker goes exactly to it.
      const near = e.type === 'pointerdown' && this.model.show?.markers.find((m) => {
        const away = tickToSec(m.tick, this.model.tempoUs) - sec
        return Math.abs(away / (end - start)) * this.overviewWidth < 6
      })
      if (near) sec = tickToSec(near.tick, this.model.tempoUs)
      this.scrollTo(sec - this.laneWidth / this.zoomLevel / 2)
      this.seekTo(sec)
    }
    this.overview.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0) return
        this.overview.setPointerCapture(e.pointerId)
        dragging = true
        jump(e)
      },
      { signal },
    )
    this.overview.addEventListener('pointermove', (e) => dragging && jump(e), { signal })
    for (const type of ['pointerup', 'pointercancel'] as const) {
      this.overview.addEventListener(type, () => (dragging = false), { signal })
    }
  }

  private toTick = (x: number) => secToTick(this.toSec(x), this.model.tempoUs)
  private tickX = (tick: number) => this.toX(tickToSec(tick, this.model.tempoUs))

  // ---------- markers ----------

  /** The markers in order, with the one being dragged where it is now. */
  private markers(): Marker[] {
    const markers = this.model.show?.markers ?? []
    const { moving } = this
    if (!moving) return markers
    return markers
      .map((m) => (m === moving.marker ? { ...m, tick: moving.tick } : m))
      .sort((a, b) => a.tick - b.tick)
  }

  /** Each marker's section fills the strip up to the next one. */
  private markerAt(x: number, y: number): Marker | null {
    if (x < LABELS || y >= this.ruler - RULER) return null
    return this.model.show?.markers.findLast((m) => this.tickX(m.tick) <= x) ?? null
  }

  private drawMarkers() {
    const { g } = this
    const markers = this.markers()
    const picked = this.moving?.marker ?? this.model.marker
    g.font = FONT
    markers.forEach((marker, i) => {
      const start = this.tickX(marker.tick)
      const end = i + 1 < markers.length ? this.tickX(markers[i + 1].tick) : this.toX(this.model.range.end)
      if (end <= LABELS || start > this.width) return
      if (start >= LABELS) {
        g.fillStyle = '#ffffff66'
        g.fillRect(Math.round(start), 0, 1, this.height)
      }
      // The name stays in view while any of its section is.
      const left = Math.max(LABELS, start)
      const width = Math.max(3, end - left - 2)
      const isPicked = picked !== null && (marker === picked || marker.tick === this.moving?.tick)
      g.save()
      g.beginPath()
      g.roundRect(left, 0, width, STRIP - 4, 4)
      g.fillStyle = isPicked ? COLORS.text : COLORS.marker
      g.fill()
      g.clip()
      g.fillStyle = isPicked ? COLORS.well : COLORS.text
      g.fillText(marker.name || 'Unnamed', left + 8, (STRIP - 4) / 2 + 1)
      g.restore()
    })
  }

  // ---------- editing ----------

  private handles(fade: Fade): Handle[] {
    let handles = this.handleCache.get(fade)
    if (!handles) this.handleCache.set(fade, (handles = handlesOf(fade)))
    const width = this.tickX(handles.at(-1)!.tick) - this.tickX(handles[0].tick)
    return handles.length > 2 && width / handles.length < HANDLE_GAP ? [] : handles
  }

  /** Where a fade value sits in a light's row. */
  private valueY(value: number, lane: number) {
    const { top, height } = this.levels(lane)
    return top + height - (value / 127) * height
  }
  private yValue(y: number, lane: number) {
    const { top, height } = this.levels(lane)
    return ((top + height - y) / height) * 127
  }

  private hit(x: number, y: number, light: number): Hit | null {
    const lane = this.model.lanes[light]
    const picked = this.model.picked.fades.length === 1 ? this.model.picked.fades[0] : null
    if (picked?.light === light) {
      const near = this.handles(picked)
        .map((h, n) => ({ n, away: Math.hypot(this.tickX(h.tick) - x, this.valueY(h.value, light) - y) }))
        .sort((a, b) => a.away - b.away)[0]
      if (near && near.away <= REACH) return { kind: 'handle', fade: picked, n: near.n }

      const left = this.tickX(picked.points[0].tick)
      const right = this.tickX(picked.points.at(-1)!.tick)
      const grip = Math.min(6, (right - left) / 4)
      if (x >= left - 4 && x <= left + grip) return { kind: 'edge', fade: picked, edge: 'start' }
      if (x >= right - grip && x <= right + 4) return { kind: 'edge', fade: picked, edge: 'end' }
    }

    // Flashes sit on top of fades. Prefer one that's under the pointer over one that's just close.
    let best: { flash: Flash; away: number } | null = null
    const from = this.toTick(x - 4)
    for (let i = lastAtOrBefore(lane.flashes, this.toTick(x + 4), (f) => f.start); i >= 0; i--) {
      if (lane.latestEnd[i] < from) break
      const flash = lane.flashes[i]
      const away = Math.max(0, this.tickX(flash.start) - x, x - this.tickX(flash.end))
      if (away <= 4 && (!best || away < best.away)) best = { flash, away }
    }
    if (best) {
      const left = this.tickX(best.flash.start)
      const right = this.tickX(best.flash.end)
      const grip = Math.min(6, (right - left) / 4)
      const edge = x < left + grip ? 'start' : x > right - grip ? 'end' : null
      return { kind: 'flash', flash: best.flash, edge }
    }

    const tick = this.toTick(x)
    const fade = lane.fadeSpans.find((s) => s.start <= tick && tick <= s.end)?.fade
    if (!fade) return null
    const onLine = Math.abs(this.valueY(fadeLevel(lane, tick), light) - y) <= 5
    return { kind: fade === picked && onLine && this.handles(fade).length ? 'line' : 'fade', fade }
  }

  private cursorAt(x: number, y: number) {
    const lane = this.laneAt(y)
    const hit = lane !== null && this.model.editable ? this.hit(x, y, lane) : null
    if (!hit) return 'text'
    if (!this.isPicked(hit)) return 'pointer'
    if (hit.kind === 'edge') return 'ew-resize'
    if (hit.kind === 'flash') return hit.edge ? 'ew-resize' : 'grab'
    return hit.kind === 'fade' ? 'grab' : 'move'
  }

  private isPicked(hit: Hit) {
    const { flashes, fades } = this.model.picked
    return hit.kind === 'flash' ? flashes.includes(hit.flash) : fades.includes(hit.fade)
  }

  /**
   * Starts dragging something that's already picked. Returns null if it isn't, because a drag should
   * then select a stretch of time, which often starts on top of a flash.
   */
  private startEdit(e: PointerEvent, hit: Hit, lane: number) {
    const { show, gridTicks, tempoUs } = this.model
    if (!show || !this.isPicked(hit)) return null
    const { picked } = this.model
    const from = { x: e.offsetX, y: e.offsetY }
    const snap = (tick: number, m: Point) => (m.altKey ? tick : Math.round(tick / gridTicks) * gridTicks)
    let moved = false
    let latest: Edited | null = null
    let label = ''
    let click = () => {}
    let update: (m: Point) => Edited
    let changesRow = false

    if (hit.kind === 'handle' || hit.kind === 'line') {
      const { fade } = hit
      const start =
        hit.kind === 'handle'
          ? { handles: this.handles(fade), at: hit.n }
          : addHandle(fade, this.handles(fade), Math.round(this.toTick(from.x)))
      const room = roomFor(show, fade)
      const origin = start.handles[start.at]
      // A fade that ends with the light off keeps doing so.
      const endsOff = start.at === start.handles.length - 1 && origin.value === 0
      label = 'reshaping a fade'
      update = (m) => {
        const free = origin.tick + (m.offsetX - from.x) / (this.tickX(1) - this.tickX(0))
        const line = snap(free, m)
        const pull = Math.abs(this.tickX(line) - this.tickX(free)) <= 6 ? line : free
        const value = endsOff ? 0 : origin.value + this.yValue(m.offsetY, lane) - this.yValue(from.y, lane)
        const spacing = secToTick(FADE_SPACING, tempoUs)
        const result = moveHandle(fade, start.handles, start.at, { tick: pull, value }, room, spacing)
        this.reshaping = { handles: result.handles, n: start.at }
        return replaceFade(show, fade, result.fade)
      }
    } else if (hit.kind === 'edge') {
      const { fade, edge } = hit
      const room = roomFor(show, fade)
      const origin = edge === 'start' ? fade.points[0].tick : fade.points.at(-1)!.tick
      label = 'stretching a fade'
      update = (m) => {
        const tick = snap(origin + this.toTick(m.offsetX) - this.toTick(from.x), m)
        return replaceFade(show, fade, stretchFade(fade, edge, tick, room, secToTick(FADE_SPACING, tempoUs)))
      }
    } else if (hit.kind === 'flash' && hit.edge) {
      const { flash, edge } = hit
      const origin = edge === 'start' ? flash.start : flash.end
      label = 'resizing a flash'
      click = () => this.pickFlash(flash, false)
      update = (m) => {
        const tick = snap(origin + this.toTick(m.offsetX) - this.toTick(from.x), m)
        return resizeFlash(show, flash, edge, tick, SHORTEST_FLASH)
      }
    } else {
      const item = hit.kind === 'flash' ? hit.flash : hit.fade
      const origin = hit.kind === 'flash' ? hit.flash.start : hit.fade.points[0].tick
      changesRow = true
      label = countItems(picked) === 1 ? `moving a ${hit.kind}` : 'moving'
      click = () => {
        if (hit.kind === 'flash') this.pickFlash(hit.flash, false)
      }
      update = (m) => {
        const dx = m.offsetX - from.x
        const ticks = Math.abs(dx) < 4 ? 0 : snap(origin + this.toTick(m.offsetX) - this.toTick(from.x), m) - origin
        const row = this.laneAt(Math.max(this.lanesTop, Math.min(this.height - 1, m.offsetY))) ?? lane
        return moveItems(show, picked, ticks, row - item.light)
      }
    }

    return {
      changesRow,
      drag: (m: Point) => {
        if (!moved && Math.hypot(m.offsetX - from.x, m.offsetY - from.y) < 4) return
        moved = true
        latest = update(m)
        this.events.preview(latest)
      },
      release: () => {
        if (latest) this.events.commit(latest, label)
        else click()
      },
    }
  }

  private pickFlash(flash: Flash, add: boolean) {
    const { flashes } = this.model.picked
    if (!add) return this.events.pick({ ...NOTHING, flashes: [flash] })
    const rest = flashes.filter((f) => f !== flash)
    this.events.pick({ ...NOTHING, flashes: rest.length < flashes.length ? rest : [...flashes, flash] })
  }

  private seekTo(sec: number) {
    const { start, end } = this.model.range
    this.following = true
    this.events.seek(Math.max(start, Math.min(end, sec)))
  }

  // ---------- drawing ----------

  private drawTimeline(position: number, pass: LivePass | null) {
    const { g, width, height, model } = this
    const { lanes, lights, tempoUs } = model
    const from = this.left
    const to = this.toSec(width)

    g.fillStyle = COLORS.panel
    g.fillRect(0, 0, width, height)
    g.textBaseline = 'middle'
    g.textAlign = 'left'

    g.save()
    g.beginPath()
    g.rect(LABELS, 0, this.laneWidth, height)
    g.clip()

    g.fillStyle = COLORS.well
    g.fillRect(LABELS, this.ruler, this.laneWidth, WAVE)
    const inRows = (paint: () => void) => {
      g.save()
      g.beginPath()
      g.rect(0, this.lanesTop, width, this.rowsHeight)
      g.clip()
      paint()
      g.restore()
    }
    inRows(() => lanes.forEach((_, i) => g.fillRect(LABELS, this.row(i).top, this.laneWidth, this.row(i).height - GAP)))

    const zero = this.toX(0)
    if (zero > LABELS) {
      g.fillStyle = COLORS.panel
      g.fillRect(LABELS, this.lanesTop, zero - LABELS, height)
      g.fillStyle = COLORS.leadIn
      g.fillRect(LABELS, this.ruler, zero - LABELS, WAVE)
    }

    this.drawGrid(from, to)
    this.drawRuler(from, to)
    this.drawMarkers()
    this.drawWave(from, to)
    inRows(() => {
      lanes.forEach((lane, i) => {
        const { top, height } = this.levels(i)
        const first = secToTick(from, tempoUs)
        const last = secToTick(to, tempoUs)
        // While recording, dim what was there before so the new pass stands out.
        if (pass) g.globalAlpha = 0.45
        this.drawLane(lane, top, height, first, last)
        g.globalAlpha = 1
        if (pass) {
          const now = Math.max(0, secToTick(position, tempoUs))
          this.drawLane(pass.lanes[i], top, height, first, Math.min(last, now))
        }
      })

      if (model.originalFades) this.drawOriginalFades(model.originalFades, secToTick(from, tempoUs), secToTick(to, tempoUs))
      else if (!pass) this.drawPickedFades()
      const { selection, original } = model
      if (original) {
        g.strokeStyle = '#ffffffb0'
        g.lineWidth = 1
        g.setLineDash([3, 3])
        const first = secToTick(from, tempoUs)
        const last = secToTick(to, tempoUs)
        for (const f of original) {
          if (f.end < first || f.start > last || (selection && !isSelected(f, selection))) continue
          const left = this.toX(tickToSec(f.start, tempoUs))
          const right = this.toX(tickToSec(f.end, tempoUs))
          const row = this.row(f.light)
          g.strokeRect(left, row.top + 1.5, Math.max(1, right - left), row.height - GAP - 3)
        }
        g.setLineDash([])
      }
      if (selection) {
        const x1 = this.toX(tickToSec(selection.from, tempoUs))
        const x2 = this.toX(tickToSec(selection.to, tempoUs))
        for (const i of selection.lights) {
          g.fillStyle = '#ffffff24'
          g.fillRect(x1, this.row(i).top, x2 - x1, this.row(i).height - GAP)
        }
        const { top } = this.row(selection.lights[0])
        const last = this.row(selection.lights.at(-1)!)
        g.strokeStyle = '#fff'
        g.lineWidth = 2
        g.strokeRect(x1, top + 1, x2 - x1, last.top + last.height - top - GAP - 2)
      }
    })

    if (zero >= LABELS) {
      g.fillStyle = COLORS.accent
      g.fillRect(Math.round(zero) - 1, this.ruler, 2, height - this.ruler)
    }
    const x = this.toX(position)
    g.fillStyle = pass ? COLORS.record : '#fff'
    g.fillRect(x - 1, this.ruler - 4, 2, height)
    g.beginPath()
    g.moveTo(x - 7, this.ruler - 12)
    g.lineTo(x + 7, this.ruler - 12)
    g.lineTo(x, this.ruler - 1)
    g.fill()
    g.restore()

    g.font = FONT
    g.fillStyle = model.liningUp ? COLORS.accent : COLORS.dim
    g.fillText(model.liningUp && model.peaks ? 'mp3 ↔ drag' : 'mp3', 0, this.ruler + WAVE / 2)
    inRows(() => {
      lights.forEach((light, i) => {
        const { top, height } = this.row(i)
        const middle = top + (height - GAP) / 2
        const detail = height > 48
        g.font = FONT_BOLD
        g.fillStyle = COLORS.text
        const slider = light.in.cc !== null
        const line = middle - (detail ? 10 : 0)
        g.fillText(light.name, 0, line, LABELS - (slider ? 76 : 12))
        if (slider) {
          const value = this.model.sliderValue(i)
          g.font = FONT
          g.fillStyle = COLORS.dim
          g.textAlign = 'right'
          g.fillText(value === null ? 'Unknown' : `${Math.round((value / 127) * 100)}%`, LABELS - 12, line)
          g.textAlign = 'left'
        }
        if (!detail) return
        g.font = FONT
        g.fillStyle = COLORS.dim
        g.fillText(`Note ${light.out.note}, CC ${light.out.cc}`, 0, middle + 12, LABELS - 12)
      })
    })
    if (this.canScrollRows) {
      const thumb = this.scrollThumb()
      g.fillStyle = '#ffffff80'
      g.beginPath()
      g.roundRect(width - 8, thumb.top, 6, thumb.height, 3)
      g.fill()
    }
  }

  private drawGrid(from: number, to: number) {
    const { g } = this
    const lines = (ticks: number, color: string, minGap: number) => {
      const step = tickToSec(ticks, this.model.tempoUs)
      if (step * this.zoomLevel < minGap) return
      g.fillStyle = color
      for (let n = Math.max(0, Math.ceil(from / step)); n * step <= to; n++) {
        g.fillRect(Math.round(this.toX(n * step)), this.ruler, 1, this.height - this.ruler)
      }
    }
    lines(this.model.gridTicks, COLORS.grid, 6)
    if (this.model.gridTicks <= PPQ) lines(PPQ, COLORS.beat, 10)
  }

  private drawRuler(from: number, to: number) {
    const { g } = this
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60].find((s) => s * this.zoomLevel > 64) ?? 120
    const decimals = step >= 1 ? 0 : step === 0.25 ? 2 : 1
    g.font = FONT
    g.fillStyle = COLORS.dim
    for (let n = Math.ceil(from / step); n * step < to; n++) {
      g.fillText(formatTime(n * step, decimals), this.toX(n * step) + 3, this.ruler - RULER / 2)
    }
  }

  private drawWave(from: number, to: number) {
    const { g } = this
    const { peaks, mp3Offset, mp3Duration, liningUp } = this.model
    const middle = this.ruler + WAVE / 2
    if (!peaks) {
      g.font = FONT
      g.fillStyle = COLORS.dim
      g.fillText('Add the mp3 to hear the song and see its waveform', Math.max(LABELS, this.toX(0)) + 14, middle)
      return
    }
    g.fillStyle = liningUp ? COLORS.accent : COLORS.wave
    // Bars stay fixed to the mp3 rather than the screen, so they don't shimmer while scrolling.
    const step = 2 / this.zoomLevel
    const last = Math.min(mp3Duration, to + mp3Offset)
    for (let n = Math.max(0, Math.floor((from + mp3Offset) / step)); n * step < last; n++) {
      const h = Math.max(1, peaks.between(n * step, (n + 1) * step) * (WAVE - 8))
      g.fillRect(this.toX(n * step - mp3Offset), middle - h / 2, 1.4, h)
    }
  }

  private drawLane(lane: Lane, top: number, height: number, fromTick: number, toTick: number) {
    const { g } = this
    const { tempoUs, selection: selected } = this.model
    const picked = new Set(this.model.picked.flashes)
    const x = (tick: number) => this.toX(tickToSec(tick, tempoUs))
    const bottom = top + height
    const { fadeTicks: ticks, fadeValues: values, fadeSpans } = lane

    /** Fills under the fade between two ticks. Each value holds until the next. */
    const curve = (start: number, end: number, color: string) => {
      const a = Math.max(start, fromTick)
      const b = Math.min(end, toTick)
      if (b <= a) return
      let i = lastAtOrBefore(ticks, a, same)
      let y = bottom - ((i < 0 ? 0 : values[i]) / 127) * height
      g.fillStyle = color
      g.beginPath()
      g.moveTo(x(a), bottom)
      g.lineTo(x(a), y)
      for (i++; i < ticks.length && ticks[i] <= b; i++) {
        const px = x(ticks[i])
        g.lineTo(px, y)
        y = bottom - (values[i] / 127) * height
        g.lineTo(px, y)
      }
      g.lineTo(x(b), y)
      g.lineTo(x(b), bottom)
      g.fill()
    }

    // A fade that doesn't end at 0 leaves the light on. Show that dimly, apart from the fades themselves.
    if (ticks.length) curve(ticks[0], Infinity, COLORS.held)
    for (const span of fadeSpans) {
      if (span.end < fromTick || span.start > toTick) continue
      const left = Math.max(LABELS - 5, x(span.start))
      const right = Math.min(this.width + 5, x(span.end))
      g.fillStyle = COLORS.unlit
      g.fillRect(left, top, Math.max(1, right - left), height)
      curve(span.start, span.end, COLORS.lit)
    }

    let i = lastAtOrBefore(lane.flashes, toTick, (f) => f.start)
    for (; i >= 0 && lane.latestEnd[i] >= fromTick; i--) {
      const flash = lane.flashes[i]
      if (flash.end < fromTick) continue
      const left = x(flash.start)
      const w = Math.max(1.5, x(flash.end) - left)
      g.beginPath()
      g.roundRect(left, top, w, height, Math.min(4, w / 3))
      if (picked.has(flash) || (selected && isSelected(flash, selected))) {
        g.strokeStyle = '#fff'
        g.lineWidth = 3
        g.stroke()
      }
      const share = 1 - flash.velocity / 127
      const fill = g.createLinearGradient(0, top, 0, bottom)
      fill.addColorStop(share, COLORS.unlit)
      fill.addColorStop(share, COLORS.lit)
      g.fillStyle = fill
      g.fill()
    }
  }

  private drawOriginalFades(fades: Fade[], first: number, last: number) {
    const { g } = this
    g.strokeStyle = '#fff'
    g.lineWidth = 1
    for (const { light, raw, points: tidy } of fades) {
      const points = raw ?? tidy
      if (points[0].tick > last || points.at(-1)!.tick < first) continue
      g.beginPath()
      let y = this.valueY(points[0].value, light)
      g.moveTo(this.tickX(points[0].tick), y)
      for (let i = Math.max(0, lastAtOrBefore(points, first, (p) => p.tick)); i < points.length; i++) {
        const x = this.tickX(points[i].tick)
        g.lineTo(x, y)
        y = this.valueY(points[i].value, light)
        g.lineTo(x, y)
        if (points[i].tick > last) break
      }
      g.stroke()
    }
  }

  private drawPickedFades() {
    const { g } = this
    const { fades } = this.model.picked
    for (const fade of fades) {
      const left = this.tickX(fade.points[0].tick)
      const right = this.tickX(fade.points.at(-1)!.tick)
      const { top, height } = this.row(fade.light)
      g.strokeStyle = '#fff'
      g.lineWidth = 2
      g.strokeRect(left, top + 2, Math.max(2, right - left), height - GAP - 4)
      if (fades.length > 1) continue

      // Grips, to show that the ends can be dragged.
      const middle = top + (height - GAP) / 2
      g.fillStyle = '#fff'
      for (const x of [left, right]) {
        g.beginPath()
        g.roundRect(x - 3, middle - 8, 6, 16, 3)
        g.fill()
      }

      const handles = this.reshaping?.handles ?? this.handles(fade)
      g.lineWidth = 2
      handles.forEach((h, n) => {
        const x = this.tickX(h.tick)
        if (x < LABELS - 10 || x > this.width + 10) return
        g.beginPath()
        g.arc(x, this.valueY(h.value, fade.light), 5, 0, Math.PI * 2)
        g.fillStyle = n === this.reshaping?.n ? COLORS.accent : '#fff'
        g.strokeStyle = COLORS.well
        g.fill()
        g.stroke()
      })
      const held = this.reshaping && handles[this.reshaping.n]
      if (!held) continue
      const text = `${Math.round((held.value / 127) * 100)}%`
      const x = Math.min(this.width - 50, this.tickX(held.tick) + 10)
      const y = Math.max(this.lanesTop + 11, this.valueY(held.value, fade.light))
      g.font = FONT
      g.fillStyle = COLORS.well
      g.beginPath()
      g.roundRect(x, y - 11, g.measureText(text).width + 14, 22, 5)
      g.fill()
      g.fillStyle = COLORS.text
      g.fillText(text, x + 7, y + 1)
    }
  }

  private drawOverview(position: number) {
    const { og, overviewWidth: width, overviewHeight: height } = this
    const { start, end } = this.model.range
    const length = Math.max(0.001, end - start)
    if (this.overviewStale) this.renderOverview(start, length)
    og.clearRect(0, 0, width, height)
    og.drawImage(this.overviewCache, 0, 0, width, height)

    const x = ((this.left - start) / length) * width
    const w = Math.max(8, (this.laneWidth / this.zoomLevel / length) * width)
    og.fillStyle = '#ffffff22'
    og.fillRect(x, 0, w, height)
    og.strokeStyle = '#fff'
    og.lineWidth = 2
    og.strokeRect(x + 1, 1, Math.min(width - x, w) - 2, height - 2)
    og.fillStyle = '#fff'
    og.fillRect(((position - start) / length) * width - 1, 0, 2, height)
  }

  private renderOverview(start: number, length: number) {
    this.overviewStale = false
    const { overviewWidth: width, overviewHeight: height, model } = this
    const cache = this.overviewCache
    cache.width = this.overview.width
    cache.height = this.overview.height
    const g = cache.getContext('2d')!
    g.scale(cache.width / width, cache.height / height)
    g.fillStyle = COLORS.well
    g.fillRect(0, 0, width, height)

    const waveHeight = model.peaks ? 20 : 0
    if (model.peaks) {
      g.fillStyle = COLORS.wave
      for (let x = 0; x < width; x += 2) {
        const at = start + (x / width) * length + model.mp3Offset
        const h = model.peaks.between(at, at + (2 / width) * length) * waveHeight
        g.fillRect(x, 2 + (waveHeight - h) / 2, 1.4, h)
      }
    }
    const rows = (height - waveHeight - 6) / Math.max(1, model.lanes.length)
    model.lanes.forEach((lane, n) => {
      const y = waveHeight + 4 + n * rows
      const tickAt = (x: number) => secToTick(start + (x / width) * length, model.tempoUs)
      let i = 0
      let held = 0
      g.fillStyle = COLORS.lit
      for (let x = 0; x < width; x++) {
        let level = held
        for (const until = tickAt(x + 1); i < lane.fadeTicks.length && lane.fadeTicks[i] < until; i++) {
          held = lane.fadeValues[i]
          level = Math.max(level, held)
        }
        g.globalAlpha = (level / 127) * 0.6
        g.fillRect(x, y, 1, rows - 1)
      }
      g.globalAlpha = 1
      const toX = (tick: number) => ((tickToSec(tick, model.tempoUs) - start) / length) * width
      for (const f of lane.flashes) g.fillRect(toX(f.start), y, Math.max(1, toX(f.end) - toX(f.start)), rows - 1)
    })
    g.font = '500 12px Barlow, system-ui, sans-serif'
    g.textBaseline = 'middle'
    const markers = model.show?.markers ?? []
    const markerX = (m: Marker) => ((tickToSec(m.tick, model.tempoUs) - start) / length) * width
    markers.forEach((marker, i) => {
      const x = markerX(marker)
      const space = (i + 1 < markers.length ? markerX(markers[i + 1]) : width) - x - 2
      g.fillStyle = '#ffffff99'
      g.fillRect(Math.round(x), 0, 1, height)
      const w = g.measureText(marker.name).width + 8
      if (!marker.name || w > space) return
      g.fillStyle = '#16171ad9'
      g.fillRect(Math.round(x) + 1, 0, w, 16)
      g.fillStyle = COLORS.text
      g.fillText(marker.name, x + 5, 8.5)
    })
  }
}
