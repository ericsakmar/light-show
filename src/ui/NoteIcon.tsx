export type NoteLength = 1 | 2 | 4 | 8 | 16

export const NOTE_NAMES: Record<NoteLength, string> = {
  1: 'Whole note',
  2: 'Half note',
  4: 'Quarter note',
  8: 'Eighth note',
  16: 'Sixteenth note',
}

export function NoteIcon({ length }: { length: NoteLength }) {
  const hollow = length <= 2
  return (
    <svg className="note" viewBox="0 0 20 28" width="17" height="24" aria-hidden="true">
      <ellipse
        cx="7.5"
        cy="22.5"
        rx={length === 1 ? 6 : 4.8}
        ry="3.6"
        transform={length === 1 ? undefined : 'rotate(-22 7.5 22.5)'}
        fill={hollow ? 'none' : 'currentColor'}
        stroke="currentColor"
        strokeWidth={hollow ? 2 : 1}
      />
      {length > 1 && <path d="M12.2 21V3" stroke="currentColor" strokeWidth="1.6" />}
      {length >= 8 && <path d="M12.2 3c.6 4.2 6 5 4.6 11.5c-.6-3.2-2.6-4.6-4.6-5.2z" fill="currentColor" />}
      {length === 16 && <path d="M12.2 9c.6 4.2 6 5 4.6 11.5c-.6-3.2-2.6-4.6-4.6-5.2z" fill="currentColor" />}
    </svg>
  )
}
