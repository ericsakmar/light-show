import { readLights, readProject, writeProject } from '../core/project'
import { DEFAULT_LIGHTS, type LightSettings, type Show } from '../core/show'

const LIGHTS = 'light-show-editor:lights'
const SHOW = 'light-show-editor:autosave'
const CORRECTION = 'light-show-editor:timing'
const UNSAVED = 'light-show-editor:unsaved'

/** The light settings to use for new shows and opened MIDI files. */
export function loadLights(): LightSettings[] {
  try {
    return readLights(JSON.parse(localStorage.getItem(LIGHTS)!))
  } catch {
    return DEFAULT_LIGHTS
  }
}

export function storeLights(lights: LightSettings[]) {
  try {
    localStorage.setItem(LIGHTS, JSON.stringify(lights))
  } catch {
    // They're still in the project file.
  }
}

/** The autosave is only a safety net. The browser may clear it, so project files are the real copy. */
export function loadAutosave(): { show: Show; unsaved: boolean; fewerLights: boolean } | null {
  try {
    const text = localStorage.getItem(SHOW)!
    return {
      show: readProject(text),
      unsaved: localStorage.getItem(UNSAVED) === 'yes',
      fewerLights: JSON.parse(text).show.lights.length < DEFAULT_LIGHTS.length,
    }
  } catch {
    return null
  }
}

export function storeAutosave(show: Show | null, unsaved = false) {
  try {
    localStorage.setItem(UNSAVED, unsaved ? 'yes' : 'no')
    if (show) localStorage.setItem(SHOW, writeProject(show))
    else localStorage.removeItem(SHOW)
  } catch {
    // Storage is full or turned off.
  }
}

/** Seconds, or null if this computer hasn't been checked. */
export function loadCorrection(): number | null {
  try {
    const value = Number(localStorage.getItem(CORRECTION) ?? NaN)
    return Number.isFinite(value) && Math.abs(value) < 1 ? value : null
  } catch {
    return null
  }
}

export function storeCorrection(seconds: number) {
  try {
    localStorage.setItem(CORRECTION, String(seconds))
  } catch {
    // It still applies until the page is closed.
  }
}

export function download(name: string, data: BlobPart, type: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type }))
  link.download = name.replace(/[/\\:*?"<>|]/g, '-')
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}
