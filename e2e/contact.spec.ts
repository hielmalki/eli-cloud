import { test, expect } from './fixtures'
import { expectNoA11yViolations } from './helpers'

async function fillInquiry(page: import('@playwright/test').Page) {
  await page.getByLabel('First name', { exact: false }).fill('Jamie')
  await page.getByLabel('Last name', { exact: false }).fill('Davis')
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill('jamie@team.example')
  await page.getByLabel('Company or team', { exact: false }).fill('Example studio')
  await page.getByLabel('Your message', { exact: false }).fill('We would like to share a small tool with our team.')
}

test('footer opens the shared public contact page and product navigation returns to the demo', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Contact us' }).click()
  await expect(page).toHaveURL(/\/contact\?source=footer$/)
  await expect(page).toHaveTitle('Contact us · eli Cloud')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Small tools.Big conversations.')
  await expect(page.getByLabel('I’d like to talk about', { exact: false })).toHaveValue('general')
  await expectNoA11yViolations(page)
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'The product' }).click()
  await expect(page).toHaveURL(/\/#product$/)
  await expect(page.getByRole('heading', { name: 'This is where your app lives.' })).toBeInViewport()
})

test('pricing and enterprise can use one form, with an email accepted before success', async ({ page }) => {
  let requests = 0
  await page.route('**/api/contact', async route => {
    requests += 1
    expect(route.request().headers()['x-csrf-token']).toBe('test-csrf')
    expect(route.request().postDataJSON()).toEqual({
      firstName: 'Jamie', lastName: 'Davis', email: 'jamie@team.example',
      company: 'Example studio', topic: 'enterprise',
      message: 'We would like to share a small tool with our team.', source: 'pricing', website: '',
    })
    await route.fulfill({ status: 200, json: { ok: true } })
  })
  await page.goto('/contact?topic=enterprise&source=pricing')
  await expect(page.getByLabel('I’d like to talk about', { exact: false })).toHaveValue('enterprise')
  await fillInquiry(page)
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('heading', { name: 'Thanks for reaching out.' })).toBeFocused()
  expect(requests).toBe(1)
  await expectNoA11yViolations(page)
})

test('validation and delivery errors preserve the inquiry and allow a retry', async ({ page }) => {
  let requests = 0
  await page.route('**/api/contact', async route => {
    requests += 1
    await route.fulfill({ status: requests === 1 ? 503 : requests === 2 ? 429 : 200, json: {} })
  })
  await page.goto('/contact')
  await page.getByRole('button', { name: 'Send message' }).click()
  expect(requests).toBe(0)
  await fillInquiry(page)
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('alert')).toContainText('Your message couldn’t be sent.')
  await expect(page.getByLabel('Your message', { exact: false })).toHaveValue('We would like to share a small tool with our team.')
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('alert')).toContainText('You’ve sent several messages.')
  await page.getByRole('button', { name: 'Send message' }).click()
  await expect(page.getByRole('heading', { name: 'Thanks for reaching out.' })).toBeVisible()
})

for (const width of [320, 390, 768, 1440]) {
  test(`public contact form fits and works at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/contact?topic=unknown&source=unknown')
    await expect(page.getByLabel('I’d like to talk about', { exact: false })).toHaveValue('general')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await fillInquiry(page)
    if (width === 390 || width === 1440) {
      await expectNoA11yViolations(page)
      await page.screenshot({ path: testInfo.outputPath(`contact-${width}.png`), fullPage: true })
    }
  })
}
