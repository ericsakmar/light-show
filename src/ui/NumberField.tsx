import { useState } from 'react'

interface Props {
  label: string
  value: number
  decimals: number
  onChange(value: number): void
}

/** A number box that only applies what was typed on Enter or when leaving it. */
export function NumberField({ label, value, decimals, onChange }: Props) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = String(Number(value.toFixed(decimals)))
  const commit = () => {
    const typed = Number(draft?.trim().replace(',', '.'))
    if (draft?.trim() && Number.isFinite(typed) && draft !== shown) onChange(typed)
    setDraft(null)
  }
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      value={draft ?? shown}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}
