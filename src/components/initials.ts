export function initials(nameOrMail: string): string {
  const parts = nameOrMail.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean)
  if (parts.length > 1) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
  return (parts[0] ?? '?').slice(0, 2).toUpperCase()
}
