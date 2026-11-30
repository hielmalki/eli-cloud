import { test, expect } from './fixtures'
import { expectNoA11yViolations } from './helpers'
import { readFileSync } from 'node:fs'

test('landing typography uses valid tracking', async ({ page }) => {
  await page.goto('/')
  const stylesheet = readFileSync('src/pages/landing/landing.css', 'utf8')
  const trackingValues = [...stylesheet.matchAll(/letter-spacing:\s*([^;]+);/g)]
    .map(match => match[1])
  const invalidValues = await page.evaluate(values => (
    values.filter(value => !CSS.supports('letter-spacing', value))
  ), trackingValues)
  expect(invalidValues).toEqual([])

  await expect(page.locator('.hero-bottom > p')).toHaveCSS('letter-spacing', '-0.4px')
})

test('eli Cloud introduces the product and its invitation-only entry', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle('eli Cloud · Small apps, shared.')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your app.Your whole team.')
  await expect(page.locator('.site-header .wordmark')).toHaveText('eli Cloud')
  await page.locator('.hero').getByRole('link', { name: 'Bring your app' }).click()
  await expect(page).toHaveURL(/#join$/)
  await expect(page.getByRole('button', { name: 'Get early access' })).toBeVisible()
  await expectNoA11yViolations(page)
})

test('product preview steps through bring, publish and share without calling the backend', async ({ page }) => {
  const apiCalls: string[] = []
  page.on('request', request => {
    if (request.url().includes('/api/')) apiCalls.push(request.url())
  })
  await page.goto('/')
  const preview = page.getByRole('tabpanel')
  await expect(preview).toContainText('Version 1 is live')
  // Seitenleiste und Inhalt stehen nebeneinander.
  const sidebar = await preview.locator('.eli-side').boundingBox()
  const main = await preview.locator('.eli-main').boundingBox()
  expect(main!.x).toBeGreaterThan(sidebar!.x + sidebar!.width)
  await page.getByRole('tab', { name: 'Bring it' }).click()
  await expect(preview).toContainText('Waiting for Claude Code or Codex')
  await expectNoA11yViolations(page)
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Publish' })).toBeFocused()
  await expect(preview).toContainText('Building version 1')
  await expectNoA11yViolations(page)
  await page.reload()
  await expect(page.getByRole('tab', { name: 'Share' })).toHaveAttribute('aria-selected', 'true')
  expect(apiCalls).toEqual([])
})

test('early access keeps the real waitlist request and shows retry feedback', async ({ page }) => {
  let submissions = 0
  await page.route('**/api/waitlist', async route => {
    expect(route.request().headers()['x-csrf-token']).toBe('test-csrf')
    expect(route.request().postDataJSON()).toEqual({ email: 'owner@team.example', source: 'footer' })
    submissions += 1
    await route.fulfill({ status: submissions === 1 ? 503 : 200, json: {} })
  })
  await page.goto('/#join')
  await page.getByLabel('Work email').fill('owner@team.example')
  await page.getByRole('button', { name: 'Get early access' }).click()
  await expect(page.getByRole('alert')).toHaveText('Something went wrong. Please try again in a moment.')
  await page.getByRole('button', { name: 'Get early access' }).click()
  await expect(page.getByText('You’re on the list. We’ll write when your spot is ready.')).toBeVisible()
  expect(submissions).toBe(2)
})

for (const width of [320, 390, 768, 1440]) {
  test(`landing fits at ${width}px with readable content and working demo`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    const hasOverflow = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    expect(await hasOverflow()).toBe(false)
    for (const step of ['Bring it', 'Publish', 'Share']) {
      await page.getByRole('tab', { name: step }).click()
      expect(await hasOverflow()).toBe(false)
    }
    await page.screenshot({ path: `screenshots/landing-${width}.png`, fullPage: true })
    if (width === 390) await expectNoA11yViolations(page)
  })
}
