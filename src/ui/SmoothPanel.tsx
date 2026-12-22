interface Props {
  /** Percent. */
  amount: number
  count: number
  onChange(amount: number): void
  onApply(): void
  onCancel(): void
}

export function SmoothPanel({ amount, count, onChange, onApply, onCancel }: Props) {
  return (
    <>
      <span>
        Smooth {count} {count === 1 ? 'fade' : 'fades'}
      </span>
      <label className="strength">
        <span className="dim">Amount</span>
        <input
          type="range"
          min="0"
          max="100"
          step="5"
          value={amount}
          onChange={(e) => onChange(e.target.valueAsNumber)}
          // Hand the keyboard back, so the space bar still plays.
          onPointerUp={(e) => e.currentTarget.blur()}
        />
        <span>{amount}%</span>
      </label>
      <span className="dim">{amount === 0 ? 'As you played it' : 'The thin line is what you played'}</span>
      <div className="group end">
        <button onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={count === 0} onClick={onApply}>
          Smooth
        </button>
      </div>
    </>
  )
}
