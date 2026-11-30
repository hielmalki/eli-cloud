import { expect, test } from './fixtures'
import { expectNoA11yViolations, shot, signIn } from './helpers'

test('Authentication pages: text, screenshots, accessibility', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /Your app\.\s*Your whole team\./ })).toBeVisible()
  await expectNoA11yViolations(page)
  await page.locator('.site-header').getByRole('link', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page).toHaveTitle('Sign in – eli Cloud')
  await expectNoA11yViolations(page)
  await shot(page, 'sign-in')

  await expect(page.getByText('Access is by invitation only.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign up' })).toHaveCount(0)
  await page.goto('/sign-up')
  await expect(page.getByRole('heading', { name: 'Registration is closed' })).toBeVisible()
  await expectNoA11yViolations(page)

  await page.goto('/forgot-password')
  await expect(page.getByRole('heading', { name: 'Forgot password' })).toBeVisible()
  await page.getByLabel('Email', { exact: true }).fill('hicham@company.example')
  await page.getByRole('button', { name: 'Send code' }).click()
  await expect(page.getByRole('heading', { name: 'Reset password' })).toBeVisible()
  await expect(page.getByLabel('New password')).toBeVisible()
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Resend code' }).click()
  await expect(page.getByRole('status')).toHaveText('Code sent again')

})

test('Sign in using only the keyboard', async ({ page }) => {
  await page.goto('/sign-in')
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Email', { exact: true })).toBeFocused()
  await page.keyboard.type('name@company.com')
  await page.keyboard.press('Tab') // Forgot password?
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Password', { exact: true })).toBeFocused()
  await page.keyboard.type('geheim')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/projects$/)
})

test('Focus is visible', async ({ page }) => {
  await page.goto('/sign-in')
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await page.keyboard.press('Tab')
  const outline = await page.getByLabel('Email', { exact: true }).evaluate((el) => getComputedStyle(el).outlineStyle)
  expect(outline).toBe('solid')
  await shot(page, 'fokus-eingabefeld')
})

test('Desktop shell: sidebar, collapse, user menu, placeholders', async ({ page }) => {
  await signIn(page)
  await expect(page.getByRole('heading', { name: /Your apps live here/, level: 1 })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Home', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.topbar')).toBeHidden()
  await expectNoA11yViolations(page)
  await shot(page, 'projects-desktop')

  await page.getByRole('button', { name: 'Toggle sidebar' }).click()
  await expect(page.locator('.sidebar')).toHaveClass(/is-collapsed/)
  await expect(page.getByRole('button', { name: 'Toggle sidebar' })).toHaveAttribute('aria-expanded', 'false')
  await shot(page, 'projects-eingeklappt')
  await page.getByRole('button', { name: 'Toggle sidebar' }).click()

  await page.getByRole('button', { name: /^User menu: Hicham El Malki/ }).click()
  await page.getByRole('menuitem', { name: 'Plans' }).click()
  await expect(page).toHaveURL(/\/billing$/)
  await expect(page.getByRole('region', { name: 'Pro plan' })).toContainText('€19')
  await page.getByRole('button', { name: 'Choose Pro' }).click()
  await expect(page.getByRole('status')).toHaveText('The Pro plan is still in development.')
  await expectNoA11yViolations(page)
  await shot(page, 'plans')

  await page.getByRole('button', { name: /^User menu: Hicham El Malki/ }).click()
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeFocused()
  await shot(page, 'nutzermenue')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toBeHidden()
  await expect(page.getByRole('button', { name: /^User menu/ })).toBeFocused()

  await page.getByRole('button', { name: /^User menu/ }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
  await page.goto('/projects')
  await expect(page).toHaveURL(/\/sign-in$/)
})

test.describe('below 900px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('Menu opens as a drawer, traps focus, and restores focus on close', async ({ page }) => {
    await signIn(page)
    await expect(page.locator('.sidebar')).toBeHidden()
    await expectNoA11yViolations(page)
    await shot(page, 'projects-mobil')

    const open = page.getByRole('button', { name: 'Open menu' })
    await open.click()
    await expect(page.locator('.sidebar')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Close menu' })).toBeFocused()
    await shot(page, 'drawer')
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => !!document.activeElement?.closest('.sidebar'))).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(page.locator('.sidebar')).toBeHidden()
    await expect(open).toBeFocused()

    await open.click()
    await page.mouse.click(380, 400) // Scrim beside the drawer
    await expect(page.locator('.sidebar')).toBeHidden()

    await open.click()
    await page.getByRole('button', { name: 'People', exact: true }).click()
    await expect(page).toHaveURL(/\/people$/)
    await expect(page.locator('.sidebar')).toBeHidden()
  })
})

test('Button text contrasts with the background (primary button, links)', async ({ page }) => {
  await page.goto('/sign-in')
  const primary = await page.getByRole('button', { name: 'Sign in', exact: true }).evaluate((el) => {
    const cs = getComputedStyle(el)
    return { color: cs.color, bg: cs.backgroundColor, weight: cs.fontWeight }
  })
  expect(primary.color).not.toBe(primary.bg)
  expect(primary.weight).toBe('600')
  const link = await page.getByRole('button', { name: 'Forgot password?' }).evaluate((el) => getComputedStyle(el).color)
  const accent = await page.evaluate(() => getComputedStyle(document.querySelector('.ssc')!).getPropertyValue('--color-accent').trim())
  const probe = await page.evaluate((c) => {
    const d = document.createElement('i')
    d.style.color = c
    document.body.append(d)
    const out = getComputedStyle(d).color
    d.remove()
    return out
  }, accent)
  expect(link).toBe(probe)
})
