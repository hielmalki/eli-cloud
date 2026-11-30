import { test, expect } from './fixtures'
import jsQR from 'jsqr'
import { expectNoA11yViolations, shot } from './helpers'

const setupKey = 'JBSWY3DPEHPK3PXP'
const setupUri = `otpauth://totp/Small%20Software%20Cloud%3Aoperator%40example.com?secret=${setupKey}&issuer=Small%20Software%20Cloud`

const user = { id: 'operator-sub', issuer: 'https://identity.example/pool', name: 'Operator', email: 'operator@example.com', initials: 'OP', avatar: 1 }

test('first password, authenticator setup, invalid code, successful sign-in', async ({ page }) => {
  let kind: string | null = null
  let signedIn = false
  await page.route('**/api/auth/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    const body = route.request().postDataJSON() || {}
    if (path.endsWith('/sign-in')) kind = 'NEW_PASSWORD_REQUIRED'
    if (path.endsWith('/challenge')) {
      if (kind === 'NEW_PASSWORD_REQUIRED') kind = 'MFA_SETUP'
      else if (body.code === '000000') return route.fulfill({ status: 400, json: { error: 'The code is incorrect. Please try again.' } })
      else { kind = null; signedIn = true }
    }
    await route.fulfill({ json: {
      user: signedIn ? user : null, expiresAt: signedIn ? Date.now() + 3600_000 : null, csrfToken: 'test-csrf',
      challenge: kind ? { kind, ...(kind === 'MFA_SETUP' ? { setupKey, setupUri } : {}) } : null,
    } })
  })
  await page.goto('/sign-in')
  await page.getByLabel('Email', { exact: true }).fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill('Temporary-password-1!')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Set your password' })).toBeVisible()
  await expect(page.getByLabel('Authenticator code')).toHaveCount(0)
  await page.getByLabel('New password').fill('New-password-2!')
  await page.getByRole('button', { name: 'Save password' }).click()
  await expect(page.getByRole('heading', { name: 'Set up your authenticator' })).toBeVisible()
  const qr = page.getByRole('img', { name: 'Authenticator setup QR code' })
  await expect(qr).toBeVisible()
  await expect(page.getByLabel('Authenticator setup key')).toBeHidden()
  const pixels = await qr.evaluate(async (svg) => {
    const image = new Image()
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg))
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0, 256, 256)
    return Array.from(ctx.getImageData(0, 0, 256, 256).data)
  })
  expect(jsQR(new Uint8ClampedArray(pixels), 256, 256)?.data).toBe(setupUri)
  await expectNoA11yViolations(page)
  await shot(page, 'authenticator-setup')
  await page.getByText('Can’t scan the code?', { exact: true }).click()
  await expect(page.getByLabel('Authenticator setup key')).toHaveValue(setupKey)
  await expectNoA11yViolations(page)
  await page.getByLabel('Authenticator code', { exact: true }).fill('000000')
  await page.getByRole('button', { name: 'Verify', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText('The code is incorrect. Please try again.')
  await expect(page).toHaveURL(/\/code$/)
  await page.getByLabel('Authenticator code', { exact: true }).fill('123456')
  await page.getByRole('button', { name: 'Verify', exact: true }).click()
  await expect(page).toHaveURL(/\/projects$/)
  await expect(page.getByRole('button', { name: 'User menu: Operator' })).toBeVisible()
})

test('returning user sees authenticator challenge without setup key', async ({ page }) => {
  await page.route('**/api/auth/session', (route) => route.fulfill({ json: { user: null, challenge: { kind: 'SOFTWARE_TOKEN_MFA' }, expiresAt: null, csrfToken: 'test-csrf' } }))
  await page.goto('/code')
  await expect(page.getByRole('heading', { name: 'Two-step verification' })).toBeVisible()
  await expect(page.getByLabel('Authenticator setup key')).toHaveCount(0)
  await expect(page.getByRole('img', { name: 'Authenticator setup QR code' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Resend code' })).toHaveCount(0)
  await expectNoA11yViolations(page)
})

test('sign-in errors are visible and do not open protected routes', async ({ page }) => {
  await page.route('**/api/auth/sign-in', (route) => route.fulfill({ status: 401, json: { error: 'The email, password, or sign-in session is invalid.' } }))
  await page.goto('/sign-in')
  await page.getByLabel('Email', { exact: true }).fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill('wrong-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('invalid')
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled()
  await page.goto('/projects')
  await expect(page).toHaveURL(/\/sign-in$/)
})

test('old demo session markers cannot authenticate a user', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('ssc.session', '1'))
  await page.goto('/projects')
  await expect(page).toHaveURL(/\/sign-in$/)
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
})


test('authenticator setup fits a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.route('**/api/auth/session', (route) => route.fulfill({ json: { user: null, challenge: { kind: 'MFA_SETUP', setupKey, setupUri }, expiresAt: null, csrfToken: 'test-csrf' } }))
  await page.goto('/code')
  await expect(page.getByRole('img', { name: 'Authenticator setup QR code' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByText('Can’t scan the code?', { exact: true }).click()
  await expect(page.getByLabel('Authenticator setup key')).toHaveValue(setupKey)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await shot(page, 'authenticator-setup-mobile')
})
