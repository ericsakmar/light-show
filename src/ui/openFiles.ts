import type { Player } from '../audio/player'
import { importShow } from '../core/importShow'
import { readProject } from '../core/project'
import { emptyShow, type LightSettings, type Show } from '../core/show'
import { findMusic, Peaks } from '../core/waveform'

export interface Track {
  name: string
  buffer: AudioBuffer
  peaks: Peaks
  music: { start: number; end: number }
}

export interface Session {
  show: Show | null
  track: Track | null
}

const isMidi = (f: File) => /\.midi?$/i.test(f.name) || /midi/.test(f.type)
const isProject = (f: File) => /\.json$/i.test(f.name)
const isAudio = (f: File) => /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(f.name) || f.type.startsWith('audio/')
const withoutExtension = (name: string) => name.replace(/(\.lightshow)?\.[^.]+$/, '')
const toMs = (sec: number) => Math.round(sec * 1000) / 1000

/** Sorts files by what they are. Returns null if none of them can be opened. */
export function sortFiles(files: File[]) {
  const showFile = files.find(isProject) ?? files.find(isMidi)
  const audioFile = files.find((f) => !isMidi(f) && isAudio(f))
  return showFile || audioFile ? { showFile, audioFile } : null
}

/** Opens a project or MIDI file, an mp3, or both, on top of what's already open. */
export async function openFiles(
  { showFile, audioFile }: { showFile?: File; audioFile?: File },
  now: Session,
  lights: LightSettings[],
  player: Player,
): Promise<{ show: Show; track: Track | null; message: string }> {
  const notes: string[] = []
  let { show, track } = now

  if (showFile && isProject(showFile)) {
    show = readProject(await showFile.text())
    if (track?.name !== show.mp3Name) track = null
    notes.push(`Opened ${showFile.name}.`)
  } else if (showFile) {
    const data = new Uint8Array(await showFile.arrayBuffer())
    const opened = importShow(data, withoutExtension(showFile.name), lights)
    // An mp3 added before any lights belongs with this file. Otherwise it's from the last show.
    if (track && show && show.flashes.length + show.fades.length === 0) {
      show = { ...opened.show, mp3Name: show.mp3Name, mp3Offset: show.mp3Offset, markers: show.markers }
    } else {
      show = opened.show
      track = null
    }
    notes.push(`Opened ${showFile.name}.`)
    if (opened.unmatchedNotes) {
      notes.push(
        `${opened.unmatchedNotes} notes don’t match any light, so they aren’t shown. Set the file’s numbers in Lights, then open it again.`,
      )
    }
  }

  if (audioFile) {
    const buffer = await player.decode(await audioFile.arrayBuffer()).catch(() => {
      throw new Error(`The browser couldn’t read ${audioFile.name}.`)
    })
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
    const music = findMusic(channels, buffer.sampleRate)
    track = { name: audioFile.name, buffer, peaks: new Peaks(channels, buffer.sampleRate), music }

    if (!show) {
      show = emptyShow(withoutExtension(audioFile.name), lights)
      notes.push('Started a new show. Set its tempo, or tap along.')
    }
    if (show.mp3Name === audioFile.name) {
      notes.push(`Added ${audioFile.name}, lined up as before.`)
    } else {
      if (show.mp3Name) notes.push(`This show was lined up with ${show.mp3Name}, at ${show.mp3Offset} s.`)
      notes.push(`The music seems to start ${music.start.toFixed(2)} s into the mp3. Use “Line up mp3” to check.`)
      show = { ...show, mp3Name: audioFile.name, mp3Offset: toMs(music.start) }
    }
  } else if (!track) {
    notes.push(show?.mp3Name ? `Now add ${show.mp3Name} to hear it.` : 'Now add its mp3.')
  }
  return { show: show!, track, message: notes.join(' ') }
}
