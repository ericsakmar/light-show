import { describe, expect, it } from 'vitest'
import { formatTime } from './format'
import { findMusic, Peaks } from './waveform'

const RATE = 44100
/** Quiet hiss, one stray click, then a tone between two times. */
function song(from: number, to: number, length: number) {
  const s = new Float32Array(length * RATE)
  for (let i = 0; i < s.length; i++) {
    const t = i / RATE
    s[i] = Math.sin(i * 12.9898) * 0.0005
    if (t >= from && t < to) s[i] += Math.cos((t - from) * 2 * Math.PI * 220) * 0.5
  }
  s[Math.round(0.2 * RATE)] = 0.4
  return s
}

describe('findMusic', () => {
  it('finds the start and end past hiss and clicks', () => {
    const { start, end } = findMusic([song(0.8, 4, 5)], RATE)
    expect(start).toBeCloseTo(0.8, 3)
    expect(end).toBeCloseTo(4, 1)
  })
  it('copes with silence and very short audio', () => {
    expect(findMusic([new Float32Array(RATE)], RATE)).toEqual({ start: 0, end: 1 })
    expect(findMusic([new Float32Array(0)], RATE).start).toBe(0)
  })
})

it('reports the same peaks at every zoom level', () => {
  const peaks = new Peaks([song(10, 20, 30)], RATE)
  for (const width of [0.001, 0.05, 1, 5]) {
    expect(peaks.between(12, 12 + width)).toBeGreaterThan(0.3)
    expect(peaks.between(3, 3 + width)).toBeLessThan(0.01)
  }
  expect(peaks.between(-5, -4)).toBe(0)
  expect(peaks.between(40, 41)).toBe(0)
})

it('formats times', () => {
  expect(formatTime(59.999)).toBe('1:00.00')
  expect(formatTime(-0.8)).toBe('−0:00.80')
  expect(formatTime(223.96, 0)).toBe('3:44')
})
