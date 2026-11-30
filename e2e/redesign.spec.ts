import { test, expect, type Page } from '@playwright/test'
import { expectNoA11yViolations } from './helpers'

const liveApp = {
  id: 'live-app',
  name: 'Expense tracker',
  can_setup: true,
  can_open: true,
  can_launch: true,
  can_delete: true,
  app_url: 'https://expense.example.test',
  capabilities: { mcp: true, releaseReview: true, publishing: true, appHosting: true },
  setup: { state: 'ready', connectedAt: null, activeDeploymentId: 'live', updateFailed: false, deployment: null },
  details: { description: null, createdAt: '2026-11-03T10:00:00Z', runtime: 'running', deployments: [], people: [], activity: [] },
}

const member = { project_id: 'live-app', user_id: 'member-id', email: 'member@example.test', display_name: 'Member', status: 'active', is_owner: false, granted_at: '2026-11-02T12:00:00Z' }

test.beforeEach(async ({ page }) => {
  await page.route('**/api/connect/agents', route => route.fulfill({ json: { agents: [] } }))
  await page.route('**/api/auth/session', route => route.fulfill({ json: { user: { id: 'subject', name: 'Operator', email: 'operator@example.test', initials: 'OP', avatar: 1 }, expiresAt: Date.now() + 60000, challenge: null, csrfToken: 'test-token' } }))
  await page.route('**/api/platform/me', route => route.fulfill({ json: { id: 'internal-id', email: 'operator@example.test', displayName: 'Operator Person', platformRole: 'user', status: 'active' } }))
  await page.route('**/api/platform/overview', route => route.fulfill({ json: { projects: [{ id: 'live-app', name: 'Expense tracker', owner_user_id: 'internal-id', can_setup: true, can_share: true, setup_state: 'ready', access_status: 'enabled' }], collaborators: [member] } }))
  await page.route('**/api/projects/live-app', route => route.fulfill({ json: liveApp }))
})

/** Sammelt alles, was am Backend etwas ändern würde. */
function recordWrites(page: Page) {
  const writes: string[] = []
  page.on('request', request => {
    if (request.url().includes('/api/') && request.method() !== 'GET') writes.push(`${request.method()} ${request.url()}`)
  })
  return writes
}

async function expectNotice(page: Page, feature: string) {
  await expect(page.getByRole('status').filter({ hasText: `${feature} is still in development.` })).toBeVisible()
}

test('planned features only show a notice and change nothing', async ({ page }) => {
  const writes = recordWrites(page)

  await page.goto('/projects')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your apps live here, Operator.')
  await expectNoA11yViolations(page)
  for (const entry of ['Drop files to publish', 'Import from Git']) {
    await page.getByRole('button', { name: new RegExp(entry) }).click()
    await expectNotice(page, entry)
  }
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await expectNotice(page, 'The list view')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expectNotice(page, 'Search across eli Cloud')

  await page.goto('/settings')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expectNotice(page, 'Changing your name')
  await page.getByRole('button', { name: 'Change password' }).click()
  await expectNotice(page, 'Changing your password here')
  await expectNoA11yViolations(page)

  await page.goto('/projects/live-app')
  // Die Auswahl bleibt wie im Entwurf stehen, das Backend erfährt davon nichts.
  await page.getByLabel('Who', { exact: true }).selectOption('public')
  await expectNotice(page, 'Public access')
  await expect(page.locator('.eli-pane-bar .eli-badge')).toHaveText('Public')
  await page.getByLabel('Who', { exact: true }).selectOption('password')
  await expectNotice(page, 'Password access')
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expectNotice(page, 'Going back in the preview')
  await expectNoA11yViolations(page)
  const tools = page.getByRole('tablist', { name: 'Tools' })
  await tools.getByRole('tab', { name: 'Domains' }).click()
  await expect(page.getByRole('region', { name: 'Domains' })).toContainText('Coming soon.')
  await expectNoA11yViolations(page)
  await tools.getByRole('tab', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expectNotice(page, 'Renaming an app')
  await expectNoA11yViolations(page)

  await page.goto('/billing')
  await page.getByRole('button', { name: 'Choose Enterprise' }).click()
  await expectNotice(page, 'The Enterprise plan')

  expect(writes).toEqual([])
})

test('the people tool removes a person through the existing revoke endpoint', async ({ page }) => {
  const writes = recordWrites(page)
  const withMember = { ...liveApp, details: { ...liveApp.details, people: [{ id: 'member-id', name: 'Member', email: 'member@example.test', status: 'active' }] } }
  await page.route('**/api/projects/live-app', route => route.fulfill({ json: withMember }))
  await page.route('**/api/projects/live-app/grants/member-id/revoke', route => route.fulfill({ json: { revoked: true } }))
  await page.goto('/projects/live-app?tool=people')
  const people = page.getByRole('region', { name: 'Who can open this' })
  await expect(people.getByRole('table', { name: 'People with access' })).toContainText('Operator (you)')
  await expect(people.getByRole('table', { name: 'People with access' })).toContainText('You and 1')
  await expectNoA11yViolations(page)
  await people.getByRole('button', { name: 'Remove Member' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Access removed.' })).toBeVisible()
  expect(writes).toEqual(['POST http://127.0.0.1:5173/api/projects/live-app/grants/member-id/revoke'])
})

test('republish copies a fresh message from the app page', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => localStorage.setItem('copied', text) } }))
  await page.goto('/projects/live-app')
  await page.getByRole('region', { name: 'Republish' }).getByRole('button', { name: 'Republish' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Copy message' }).click()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('copied'))).toContain('project id live-app')
})

test('former addresses keep working', async ({ page }) => {
  await page.goto('/team?project=live-app')
  await expect(page).toHaveURL(/\/people\?project=live-app$/)
  await page.goto('/account')
  await expect(page).toHaveURL(/\/settings$/)
})

for (const width of [390, 2500]) {
  test(`signed-in pages fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    for (const path of ['/projects', '/apps', '/people', '/settings', '/billing', '/projects/live-app', '/projects/new']) {
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true)
      const dialog = page.getByRole('dialog')
      if (path === '/projects/new') {
        // Der Dialog liegt im hellen Design, auch wenn er direkt beim Laden erscheint.
        await expect(dialog).toHaveCSS('background-color', 'rgb(252, 252, 251)')
      }
      await page.screenshot({ path: `screenshots/redesign-${width}${path.replaceAll('/', '-')}.png`, fullPage: true })
    }
  })
}
