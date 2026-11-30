import { fail } from './errors.mjs'

// Policies consume current PostgreSQL rows, never browser-supplied roles.
export const forbidden = () => fail(403, 'Access denied.')
export function requireActive(user) {
  if (!user || user.status !== 'active') throw forbidden()
  return user
}
export function requirePlatformAdmin(user) {
  requireActive(user)
  if (user.platform_role !== 'platform_admin') throw forbidden()
}
export function requireProjectAccess(user, context) {
  requireActive(user)
  if (!context || context.access_status !== 'enabled' || !context.has_grant || !context.is_ready) throw forbidden()
}
export function requireGrantManager(user, context) {
  requireActive(user)
  if (!context || context.access_status !== 'enabled') throw forbidden()
  if (context.owner_user_id !== user.id) throw forbidden()
}

export function requireProjectSetup(user, context) {
  requireActive(user)
  if (!context || context.owner_user_id !== user.id || context.access_status !== 'enabled') throw forbidden()
}

// Löschen darf der Owner und jeder Platform-Admin. Ein Projekt, das schon gelöscht wird, nicht noch einmal.
// Gesperrte und archivierte Projekte dürfen gelöscht werden, sonst blieben ihre AWS-Kosten bestehen.
export function requireProjectDeletion(user, context) {
  requireActive(user)
  if (!context || context.access_status === 'deleting') throw forbidden()
  const isOwner = context.owner_user_id === user.id
  const isAdmin = user.platform_role === 'platform_admin'
  if (!isOwner && !isAdmin) throw forbidden()
}

// Ansehen darf ein Projekt, das gerade gelöscht wird, nur der Owner oder ein Platform-Admin.
// So sehen sie den Stand des Abbaus, bis das Projekt wirklich weg ist.
export function requireDeletingProjectView(user, context) {
  requireActive(user)
  if (!context || context.access_status !== 'deleting') throw forbidden()
  const isOwner = context.owner_user_id === user.id
  const isAdmin = user.platform_role === 'platform_admin'
  if (!isOwner && !isAdmin) throw forbidden()
}
