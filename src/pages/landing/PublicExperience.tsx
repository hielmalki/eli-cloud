import { Outlet, useLocation } from 'react-router-dom'
import { Landing } from './Landing'

export function PublicExperience() {
  const { pathname } = useLocation()
  const isHome = pathname === '/'
  const isContact = pathname === '/contact'

  return (
    <>
      {/* Keep the homepage mounted so closing sign-in preserves its demo state. */}
      {!isContact && (
        <div inert={!isHome} aria-hidden={!isHome ? true : undefined}>
          <Landing active={isHome} />
        </div>
      )}
      <Outlet />
    </>
  )
}
