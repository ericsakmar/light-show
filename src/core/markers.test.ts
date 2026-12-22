import { describe, expect, it } from 'vitest'
import { copy, paste } from './clip'
import { exportShow } from './exportShow'
import { NO_HISTORY, redo, remember, undo } from './history'
import { addMarker, changeMarker, deleteMarker, nearestBeat, sectionOf } from './markers'
import { readProject, writeProject } from './project'
import { emptyShow, type Show } from './show'

const mark = (show: Show, ...marks: [number, string][]) =>
  marks.reduce((s, [tick, name]) => {
    const added = addMarker(s, tick)
    return changeMarker(added.show, added.marker, { name })!.show
  }, show)
const names = (show: Show) => show.markers.map((m) => [m.tick, m.name])
const song = mark(emptyShow('Song'), [7680, 'Chorus'], [0, 'Intro'], [3840, 'Verse'])

describe('markers', () => {
  it('snap to the nearest beat, from the start of the show', () => {
    expect([-500, 100, 479, 481, 1500].map(nearestBeat)).toEqual([0, 0, 0, 960, 1920])
  })
  it('stay in order, one to a beat, with names of their own', () => {
    expect(names(song)).toEqual([[0, 'Intro'], [3840, 'Verse'], [7680, 'Chorus']])
    const again = addMarker(song, 3840)
    expect([again.show, again.marker, again.isNew]).toEqual([song, song.markers[1], false])
    const two = addMarker(addMarker(song, 960).show, 1920).show
    expect(two.markers.map((m) => m.name)).toEqual(['Intro', 'Section 1', 'Section 2', 'Verse', 'Chorus'])
  })
  it('move past each other, but not onto each other', () => {
    expect(names(changeMarker(song, song.markers[0], { tick: 4800 })!.show)).toEqual([[3840, 'Verse'], [4800, 'Intro'], [7680, 'Chorus']])
    expect(changeMarker(song, song.markers[0], { tick: 3840 })).toBeNull()
    expect(names(song)[0]).toEqual([0, 'Intro'])
  })
  it('can be deleted', () => expect(names(deleteMarker(song, song.markers[1]))).toEqual([[0, 'Intro'], [7680, 'Chorus']]))

  it('select up to the next one, or to the end', () => {
    expect(sectionOf(song, song.markers[1], 20000)).toEqual({ from: 3840, to: 7680, lights: [0, 1, 2, 3, 4, 5, 6, 7] })
    expect(sectionOf(song, song.markers[2], 20000).to).toBe(20000)
  })
  it('make one section match another', () => {
    const lit: Show = {
      ...song,
      flashes: [{ light: 6, start: 0, end: 480, velocity: 127, releaseVelocity: 64 }],
      fades: [{ light: 1, points: [{ tick: 960, value: 90 }, { tick: 1920, value: 0 }] }],
    }
    const { show } = paste(lit, copy(lit, sectionOf(lit, lit.markers[0], 20000)), lit.markers[2].tick)
    expect(show.flashes.map((f) => [f.light, f.start])).toEqual([[6, 0], [6, 7680]])
    expect(show.fades.map((f) => f.points[0].tick)).toEqual([960, 8640])
    expect(show.markers).toEqual(song.markers)
  })

  it('are saved in projects, and older projects open without any', () => {
    expect(readProject(writeProject(song)).markers).toEqual(song.markers)
    const older = JSON.parse(writeProject(song))
    delete older.show.markers
    expect(readProject(JSON.stringify(older)).markers).toEqual([])
    older.show.markers = [{ tick: -1, name: 'x' }]
    expect(() => readProject(JSON.stringify(older))).toThrow(/damaged/)
  })
  it('never change the MIDI file', () => expect(exportShow(song)).toEqual(exportShow(emptyShow('Song'))))

  it('can be undone', () => {
    const { show } = addMarker(song, 960)
    const back = undo(remember(NO_HISTORY, song, 'adding a marker'), show)!
    expect(back.show.markers).toEqual(song.markers)
    expect(redo(back.history, back.show)!.show.markers).toEqual(show.markers)
  })
})
