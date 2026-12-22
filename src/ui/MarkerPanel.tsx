import { useEffect, useRef } from 'react'
import type { Marker } from '../core/show'

interface Props {
  marker: Marker
  /** True right after adding it, to go straight to typing a name. */
  naming: boolean
  onRename(name: string): void
  onDoneNaming(): void
  onSelect(): void
  onDelete(): void
}

export function MarkerPanel({ marker, naming, onRename, onDoneNaming, onSelect, onDelete }: Props) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (naming) input.current?.select()
  }, [naming, marker.tick])
  return (
    <>
      <input
        ref={input}
        className="marker-name"
        aria-label="Marker name"
        placeholder="Name"
        value={marker.name}
        onChange={(e) => onRename(e.target.value)}
        // Hand the keyboard back, so the shortcuts work again.
        onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && e.currentTarget.blur()}
        onBlur={onDoneNaming}
      />
      {naming ? <span className="dim">Press Enter when it’s named</span> : null}
      <button title="Or double-click the marker" onClick={onSelect}>
        Select section
      </button>
      <button onClick={onDelete}>Delete marker</button>
    </>
  )
}
