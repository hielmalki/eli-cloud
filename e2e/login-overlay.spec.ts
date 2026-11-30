import { test, expect } from './fixtures'
import { expectNoA11yViolations } from './helpers'

test('sign in overlays the existing homepage and closing preserves its demo', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('tab', { name: 'Bring it' }).click()
  await page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Sign in' }).click()
  const dialog = page.getByRole('dialog', { name: 'Sign in', exact: true })
  await expect(dialog).toBeVisible()
  await expect(page.locator('.hero')).toBeVisible()
  expect(await page.locator('.hero').evaluate(element => !!element.closest('[inert]'))).toBe(true)
  await expect(dialog.getByText('eli Cloud', { exact: true })).toBeVisible()
  await expect(dialog.getByLabel('Email', { exact: true })).toBeVisible()
  await expect(dialog.getByLabel('Password', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('link', { name: /create account/i })).toHaveCount(0)
  await expectNoA11yViolations(page)
  const backgroundScroll = await page.evaluate(() => window.scrollY)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/$/)
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Bring it' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.site-header .header-login')).toBeFocused()
  expect(await page.evaluate(() => window.scrollY)).toBe(backgroundScroll)
})

test('direct links, reload and browser history keep the modal route working', async ({ page }) => {
  await page.goto('/sign-in')
  await expect(page.getByRole('dialog', { name: 'Sign in', exact: true })).toBeVisible()
  await expect(page).toHaveTitle('Sign in – eli Cloud')
  await page.reload()
  await expect(page.getByRole('dialog', { name: 'Sign in', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Close sign in' }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.locator('.site-header').getByRole('link', { name: 'Sign in' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goForward()
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('keyboard focus stays in the dialog and password reset uses the same overlay', async ({ page }) => {
  await page.goto('/sign-in')
  const dialog = page.getByRole('dialog', { name: 'Sign in', exact: true })
  await expect(dialog).toBeVisible()
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true)
  }
  await page.getByRole('button', { name: 'Forgot password?' }).click()
  await expect(page.getByRole('dialog', { name: 'Forgot password', exact: true })).toBeVisible()
  await expect(page.locator('.hero')).toBeVisible()
  await page.getByRole('button', { name: 'Back to sign in' }).click()
  await expect(page.getByRole('dialog', { name: 'Sign in', exact: true })).toBeVisible()
})

for (const width of [320, 390, 1440]) {
  test(`login dialog fits at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 850 })
    await page.goto('/sign-in')
    const dialog = page.getByRole('dialog', { name: 'Sign in', exact: true })
    await expect(dialog).toBeVisible()
    const fits = await dialog.evaluate(element => {
      const box = element.getBoundingClientRect()
      return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight
    })
    expect(fits).toBe(true)
    await expectNoA11yViolations(page)
    await page.screenshot({ path: testInfo.outputPath(`login-${width}.png`) })
  })
}
