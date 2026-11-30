import { test as base, expect } from '@playwright/test'

const user = { id: 'test-user', issuer: 'https://identity.example/test', name: 'Hicham El Malki', email: 'hicham@company.example', initials: 'HM', avatar: 1 }

/** UI-only fixture. Real cookie/session controls are tested against the backend separately. */
export const test = base.extend({
  page: async ({ page }, providePage) => {
    let signedIn = false
    await page.route('**/api/auth/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path.endsWith('/sign-in')) signedIn = true
      if (path.endsWith('/sign-out') || path.endsWith('/reset-password')) signedIn = false
      if (path.endsWith('/sign-up')) return route.fulfill({ status: 403, json: { error: 'Registration is closed.' } })
      await route.fulfill({ json: { user: signedIn ? user : null, challenge: null, expiresAt: signedIn ? Date.now() + 3600_000 : null, csrfToken: 'test-csrf' } })
    })
    await providePage(page)
  },
})
export { expect }
