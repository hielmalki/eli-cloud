export function SortIndicator({ direction }: { direction: 'asc' | 'desc' | null }) {
  const cls = direction === 'asc' ? 'is-asc' : direction === 'desc' ? 'is-desc' : ''
  return (
    <span className={`sort-ind ${cls}`.trim()} aria-hidden="true">
      <svg className="up" viewBox="0 0 8 5"><path d="M0 5 4 0l4 5z" /></svg>
      <svg className="down" viewBox="0 0 8 5"><path d="M0 0l4 5 4-5z" /></svg>
    </span>
  )
}
