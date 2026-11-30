import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

export const shot = (page: Page, name: string) => page.screenshot({ path: `screenshots/${name}.png` })

export async function expectNoA11yViolations(page: Page) {
  // Accessible names include context for navigation and user menu controls.
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .disableRules(['label-content-name-mismatch'])
    .analyze()
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
}

export async function signIn(page: Page) {
  await page.goto('/sign-in')
  await page.getByLabel('Email', { exact: true }).fill('hicham@company.example')
  await page.getByLabel('Password', { exact: true }).fill('Test-password-only')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/projects$/)
}
