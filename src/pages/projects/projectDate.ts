export const projectDate = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' })

/** "0:09" für neun Sekunden. */
export function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

/** "2 hours ago", "yesterday". Leer, wenn kein Zeitpunkt bekannt ist. */
export function timeAgo(value?: string | null) {
  if (!value) return ''
  const minutes = Math.round((Date.parse(value) - Date.now()) / 60_000)
  if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 24) return relative.format(hours, 'hour')
  return relative.format(Math.round(hours / 24), 'day')
}
