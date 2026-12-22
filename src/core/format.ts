export function formatTime(sec: number, decimals = 2): string {
  const unit = 10 ** decimals
  const total = Math.round(Math.abs(sec) * unit)
  const minutes = Math.floor(total / (60 * unit))
  const seconds = ((total - minutes * 60 * unit) / unit).toFixed(decimals)
  const sign = sec < 0 && total > 0 ? '−' : ''
  return `${sign}${minutes}:${seconds.padStart(decimals ? decimals + 3 : 2, '0')}`
}
