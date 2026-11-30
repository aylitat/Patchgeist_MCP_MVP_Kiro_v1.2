/** A coloured status badge. The text is the raw status, so tests and screen readers still see the same words. */
export function Chip({ value }: { value: string }) {
  return <span className={`chip s-${value}`}>{value}</span>;
}
