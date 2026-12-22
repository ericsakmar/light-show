export type NoteLength = 4 | 8 | 16 | 32

export const NOTE_NAMES: Record<NoteLength, string> = {
  4: 'Quarter note',
  8: 'Eighth note',
  16: 'Sixteenth note',
  32: 'Thirty-second note',
}

export function NoteIcon({ length }: { length: NoteLength }) {
  const flags = Math.log2(length) - 2
  // Three flags need a longer stem, and sit closer together.
  const [top, gap] = flags > 2 ? [0.5, 4.5] : [3, 6]
  return (
    <svg className="note" viewBox="0 0 20 28" width="17" height="24" aria-hidden="true">
      <ellipse cx="7.5" cy="22.5" rx="5.2" ry="4" transform="rotate(-22 7.5 22.5)" fill="currentColor" />
      <path d={`M12.2 21V${top}`} stroke="currentColor" strokeWidth="1.6" />
      {Array.from({ length: flags }, (_, i) => (
        <path
          key={i}
          d={`M12.2 ${top + i * gap}c.6 4.2 6 5 4.6 11.5c-.6-3.2-2.6-4.6-4.6-5.2z`}
          fill="currentColor"
        />
      ))}
    </svg>
  )
}
