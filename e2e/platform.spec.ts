import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/connect/agents', r => r.fulfill({ json: { agents: [] } }))
  await page.route('**/api/auth/session', route => route.fulfill({ json: { user: { id: 'subject', name: 'Operator', email: 'operator@example.test', initials: 'OP', avatar: 1 }, expiresAt: Date.now() + 60000, challenge: null, csrfToken: 'test-token' } }))
  await page.route('**/api/platform/me', route => route.fulfill({ json: { id: 'internal-id', email: 'operator@example.test', displayName: 'Operator', platformRole: 'user', status: 'active' } }))
  await page.route('**/api/platform/overview', route => route.fulfill({ json: { workspaces: [], projects: [] } }))
})
test('real empty team list has no demo members or fake actions', async ({ page }) => {
  await page.goto('/team')
  await expect(page.getByText('Nobody else yet', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open platform administration' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Invite person' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Home', exact: true }).click()
  await expect(page.getByText('No apps yet', { exact: true })).toBeVisible()
  await page.screenshot({ path: 'screenshots/platform-live-empty.png', fullPage: true })
})
test('admin view reads real endpoint and confirms a protected status change', async ({ page }) => {
  let suspended = false
  await page.route('**/api/admin/users', route => route.fulfill({ json: { items: [{ id: 'other-id', email: 'other@example.test', status: suspended ? 'suspended' : 'active' }], nextCursor: null } }))
  await page.route('**/api/admin/users/other-id/status', async route => {
    expect(route.request().method()).toBe('PATCH')
    expect(route.request().headers()['x-csrf-token']).toBe('test-token')
    expect(route.request().postDataJSON()).toEqual({ status: 'suspended' })
    suspended = true
    await route.fulfill({ json: { id: 'other-id', status: 'suspended' } })
  })
  page.on('dialog', dialog => dialog.accept())
  await page.goto('/admin')
  await page.getByRole('button', { name: 'Suspend', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Reactivate' })).toBeVisible()
})
test('denied admin page exposes no stale list', async ({ page }) => {
  await page.route('**/api/admin/users', route => route.fulfill({ status: 403, json: { error: 'Access denied.' } }))
  await page.goto('/admin')
  await expect(page.getByRole('alert')).toContainText('Access denied.')
  await expect(page.getByRole('button', { name: 'Suspend', exact: true })).toHaveCount(0)
})

test('owner shares with a registered user; an unknown email stays in the people tool', async ({ page }) => {
  await page.route('**/api/platform/overview', route => route.fulfill({ json: { workspaces: [], projects: [{ id: 'project-id', name: 'Owner Project', can_share: true, can_open: true, access_status: 'enabled', observed_runtime_state: 'unknown' }] } }))
  await page.route('**/api/projects/project-id/grants', async route => {
    expect(route.request().headers()['x-csrf-token']).toBe('test-token')
    expect(route.request().method()).toBe('POST')
    if (route.request().postDataJSON().email === 'missing@example.test') return route.fulfill({ status: 404, json: { error: 'No registered platform user was found for this email.' } })
    expect(route.request().postDataJSON()).toEqual({ email: 'member@example.test' })
    await route.fulfill({ json: { granted: true, alreadyGranted: false } })
  })
  await page.route('**/api/projects/project-id', route => route.fulfill({ json: { id: 'project-id', name: 'Owner Project', can_setup: true, setup: { state: 'created', connectedAt: null, activeDeploymentId: null, deployment: null, updateFailed: false } } }))
  await page.goto('/projects/project-id')
  // "Share" öffnet im Arbeitsbereich das Werkzeug "Who can open this".
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  const people = page.getByRole('region', { name: 'Who can open this' })
  await expect(page).toHaveURL(/tool=people/)
  await people.getByLabel('Email', { exact: true }).fill('jonas')
  await people.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(people.getByRole('alert')).toContainText('Enter a full email address')
  await people.getByLabel('Email', { exact: true }).fill('missing@example.test')
  await people.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(people.getByRole('alert')).toContainText('No registered platform user')
  await expect(people.getByLabel('Email', { exact: true })).toHaveValue('missing@example.test')
  await people.getByLabel('Email', { exact: true }).fill('member@example.test')
  await people.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Access granted' })).toBeVisible()
  await expect(people.getByLabel('Email', { exact: true })).toHaveValue('')
})

test('app tiles have working search and owner filter, and the first tile opens the connect window', async ({ page }) => {
  await page.route('**/api/platform/overview', route => route.fulfill({ json: { workspaces: [], collaborators: [], projects: [
    { id: 'owned', name: 'Budget Tracker', description: 'Track expenses', owner_user_id: 'internal-id', active_deployment_id: null, can_setup: true, can_share: true, updated_at: '2026-11-02T12:00:00Z' },
    { id: 'shared', name: 'Sprint Board', owner_user_id: 'someone-else', active_deployment_id: 'published', latest_version: 4, can_open: true }
  ] } }))
  await page.goto('/projects')
  const apps = page.getByRole('list', { name: 'Apps' })
  await expect(apps.getByRole('listitem').filter({ hasText: 'Sprint Board' })).toContainText('Live')
  await page.getByRole('button', { name: 'Yours 1' }).click()
  await expect(apps.getByRole('link', { name: 'Budget Tracker' })).toBeVisible()
  await expect(apps.getByRole('link', { name: 'Sprint Board' })).toHaveCount(0)
  await page.getByLabel('Search apps').fill('nothing')
  await expect(page.getByText('No matching apps', { exact: true })).toBeVisible()
  await page.getByLabel('Search apps').fill('')
  await page.getByRole('button', { name: 'All 2', exact: true }).click()
  await page.screenshot({ path: 'screenshots/restored-project-table.png', fullPage: true })
  await page.getByRole('link', { name: /Connect your AI tool/ }).click()
  await expect(page.getByRole('heading', { name: 'Connect your AI tool', exact: true })).toBeVisible()
  await expect(page.getByLabel('Name your app')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Copy message' })).toBeFocused()
  await page.screenshot({ path: 'screenshots/restored-project-setup.png', fullPage: true })
})
test('member table shows real per-project permissions and removes only the selected grant', async ({ page }) => {
  let removed = false
  await page.route('**/api/platform/overview', route => route.fulfill({ json: { workspaces: [], projects: [{ id: 'project-id', name: 'Owner Project', can_share: true }], collaborators: removed ? [] : [{ project_id: 'project-id', user_id: 'member-id', email: 'member@example.test', display_name: 'Member', status: 'active', is_owner: false, granted_at: '2026-11-02T12:00:00Z' }] } }))
  await page.route('**/api/projects/project-id/grants/member-id/revoke', async route => {
    expect(route.request().headers()['x-csrf-token']).toBe('test-token')
    removed = true
    await route.fulfill({ json: { revoked: true } })
  })
  await page.goto('/people')
  await expect(page.getByRole('table', { name: 'People with access to your apps' })).toContainText('member@example.test')
  await page.screenshot({ path: 'screenshots/restored-member-table.png', fullPage: true })
  await page.getByRole('button', { name: 'Manage member@example.test' }).click()
  await page.getByRole('button', { name: 'Remove member@example.test from Owner Project' }).click()
  await expect(page.getByRole('alertdialog')).toContainText('Access to other apps will stay unchanged.')
  await page.getByRole('button', { name: 'Remove access', exact: true }).click()
  await expect(page.getByText('Nobody else yet', { exact: true })).toBeVisible()
})

test('platform admin sees all projects and can open each one, without share actions', async ({ page }) => {
  await page.route('**/api/platform/me', route => route.fulfill({ json: { id: 'admin', email: 'admin@example.test', platformRole: 'platform_admin', status: 'active' } }))
  await page.route('**/api/admin/projects*', route => route.fulfill({ json: { items: [{ id: 'foreign-id', name: 'Owner Test Project', active_deployment_id: null, access_status: 'enabled', can_share: true }], nextCursor: null } }))
  await page.goto('/projects')
  const table = page.getByRole('list', { name: 'Apps' })
  await expect(table).toContainText('Owner Test Project')
  await expect(table).toContainText('Metadata only')
  await expect(table.getByRole('link', { name: 'Owner Test Project' })).toHaveAttribute('href', '/projects/foreign-id')
  await expect(table.getByRole('button', { name: /Share|Open|Check app access/i })).toHaveCount(0)
})

test('platform admin team directory includes unshared users, search and pagination without grant actions', async ({ page }) => {
  await page.route('**/api/platform/me', route => route.fulfill({ json: { id: 'admin', email: 'admin@example.test', platformRole: 'platform_admin', status: 'active' } }))
  await page.route('**/api/admin/users*', route => route.fulfill({ json: route.request().url().includes('after=')
    ? { items: [{ id: 'outsider', email: 'outsider@example.test', platform_role: 'user', status: 'suspended' }], nextCursor: null }
    : { items: [{ id: 'admin', email: 'admin@example.test', platform_role: 'platform_admin', status: 'active' }, { id: 'owner', email: 'owner@example.test', platform_role: 'user', status: 'active' }], nextCursor: 'owner' } }))
  await page.goto('/team')
  const table = page.getByRole('table', { name: 'Platform users' })
  await expect(table).toContainText('owner@example.test')
  await expect(table).not.toContainText('admin@example.test')
  await expect(page.getByRole('heading', { name: 'Users (1)', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Load more users' }).click()
  await expect(table).toContainText('outsider@example.test')
  await expect(table).toContainText('Suspended')
  await expect(page.getByRole('button', { name: 'Load more users' })).toHaveCount(0)
  await page.getByLabel('Search users').fill('outsider')
  await expect(table.getByRole('row')).toHaveCount(2)
  await expect(table).not.toContainText('owner@example.test')
  await expect(page.getByRole('button', { name: /Add person|Share|Remove|Grant access/i })).toHaveCount(0)
  await page.getByLabel('Search users').fill('missing')
  await expect(page.getByText('No matching users', { exact: true })).toBeVisible()
})

for (const isOwner of [true, false]) {
  test(`team hides the signed-in ${isOwner ? 'owner' : 'member'} and lists only other people`, async ({ page }) => {
    const self = { project_id: 'project-id', user_id: 'internal-id', email: 'self@example.test', display_name: 'Me', status: 'active', is_owner: isOwner, granted_at: '2026-11-02T12:00:00Z' }
    await page.route('**/api/platform/overview', route => route.fulfill({ json: {
      workspaces: [], projects: [{ id: 'project-id', name: 'Shared Project', can_share: isOwner }],
      collaborators: [self, { ...self, user_id: 'other-id', email: 'other@example.test', display_name: 'Other', is_owner: !isOwner }]
    } }))
    await page.goto('/team')
    const table = page.getByRole('table', { name: 'People with access to your apps' })
    await expect(table).toContainText('other@example.test')
    await expect(table).not.toContainText('self@example.test')
    await expect(table.getByRole('row')).toHaveCount(2)
    // Nur wer teilen darf, kann Zugriffe verwalten.
    await expect(table.getByRole('button', { name: /Manage/ })).toHaveCount(isOwner ? 1 : 0)
  })
}

test('team with only the signed-in account shows the empty state', async ({ page }) => {
  await page.route('**/api/platform/overview', route => route.fulfill({ json: {
    workspaces: [], projects: [{ id: 'project-id', name: 'Personal Project', can_share: true }],
    collaborators: [{ project_id: 'project-id', user_id: 'internal-id', email: 'self@example.test', status: 'active', is_owner: true }]
  } }))
  await page.goto('/team')
  await expect(page.getByText('Nobody else yet', { exact: true })).toBeVisible()
})

test('administration user table has search, status filter, self protection and reactivation', async ({ page }) => {
  await page.route('**/api/platform/me', route => route.fulfill({ json: { id: 'internal-id', email: 'operator@example.test', platformRole: 'platform_admin', status: 'active' } }))
  let reactivated = false
  await page.route('**/api/admin/users', route => route.fulfill({ json: { items: [
    { id: 'internal-id', email: 'operator@example.test', platform_role: 'platform_admin', status: 'active' },
    { id: 'other-id', email: 'other@example.test', platform_role: 'user', status: reactivated ? 'active' : 'suspended' }
  ], nextCursor: null } }))
  await page.route('**/api/admin/users/other-id/status', async route => {
    expect(route.request().headers()['x-csrf-token']).toBe('test-token')
    expect(route.request().postDataJSON()).toEqual({ status: 'active' })
    reactivated = true
    await route.fulfill({ json: { status: 'active' } })
  })
  await page.goto('/admin')
  const table = page.getByRole('table', { name: 'Administration users' })
  await expect(table.getByRole('row').filter({ hasText: 'operator@example.test' }).getByRole('button', { name: 'Suspend' })).toBeDisabled()
  await page.getByLabel('Filter users').selectOption('suspended')
  await expect(table).not.toContainText('operator@example.test')
  await page.getByLabel('Search users').fill('missing')
  await expect(page.getByText('No matching users', { exact: true })).toBeVisible()
  await page.getByLabel('Search users').fill('other')
  page.once('dialog', dialog => dialog.dismiss())
  await table.getByRole('button', { name: 'Reactivate' }).click()
  expect(reactivated).toBe(false)
  page.once('dialog', dialog => dialog.accept())
  await table.getByRole('button', { name: 'Reactivate' }).click()
  await expect(page.getByRole('status')).toContainText('Status updated.')
  await page.getByLabel('Filter users').selectOption('active')
  await expect(table.getByRole('button', { name: 'Suspend' })).toBeEnabled()
})

test('administration projects table preserves protected stop requests, pagination and metadata boundaries', async ({ page }) => {
  await page.route('**/api/platform/me', route => route.fulfill({ json: { id: 'internal-id', email: 'operator@example.test', platformRole: 'platform_admin', status: 'active' } }))
  await page.route('**/api/admin/users', route => route.fulfill({ json: { items: [], nextCursor: null } }))
  let stopped = false
  let requests = 0
  await page.route('**/api/admin/projects*', route => route.fulfill({ json: route.request().url().includes('after=')
    ? { items: [{ id: 'more-id', name: 'Another Project', access_status: 'enabled', active_deployment_id: null }], nextCursor: null }
    : { items: [{ id: 'project-id', name: 'Owner Project', access_status: stopped ? 'blocked' : 'enabled', observed_runtime_state: 'running', active_deployment_id: 'version-id' }], nextCursor: stopped ? null : 'project-id' } }))
  await page.route('**/api/admin/projects/project-id/stop', async route => {
    expect(route.request().method()).toBe('POST')
    expect(route.request().headers()['x-csrf-token']).toBe('test-token')
    expect(route.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
    stopped = true; requests++
    await route.fulfill({ json: { status: 'pending' } })
  })
  await page.goto('/admin')
  const sections = page.getByRole('group', { name: 'Administration sections' })
  await expect(sections.getByRole('button', { name: 'Apps', exact: true })).toHaveCount(0)
  await sections.getByRole('button', { name: 'Projects', exact: true }).click()
  const table = page.getByRole('table', { name: 'Administration projects' })
  await expect(table).toContainText('Owner Project')
  await expect(table.getByRole('link', { name: 'Owner Project' })).toHaveAttribute('href', /\/projects\//)
  await expect(table.getByRole('button', { name: /Share|Open/i })).toHaveCount(0)
  await page.getByRole('button', { name: 'Load more', exact: true }).click()
  await expect(table).toContainText('Another Project')
  await page.getByLabel('Search projects').fill('Owner')
  await expect(table).not.toContainText('Another Project')
  page.once('dialog', dialog => dialog.dismiss())
  await table.getByRole('button', { name: 'Block and request stop' }).click()
  expect(requests).toBe(0)
  page.once('dialog', dialog => dialog.accept())
  await table.getByRole('button', { name: 'Block and request stop' }).click()
  await expect(page.getByRole('status')).toContainText('Stop request pending')
  await expect(table.getByRole('button', { name: 'Access blocked' })).toBeDisabled()
  await expect(table).toContainText('Running')
  await page.getByLabel('Filter projects').selectOption('blocked')
  await expect(table).toContainText('Owner Project')
  expect(requests).toBe(1)
})

test('pending shared project is visible without a setup link, and direct URL denies instructions', async ({ page }) => {
  await page.route('**/api/platform/overview', route => route.fulfill({ json: { projects: [{ id: 'pending', name: 'Pending Project', owner_user_id: 'owner', can_open: false, can_setup: false, active_deployment_id: null }] } }))
  await page.route('**/api/projects/pending', route => route.fulfill({ status: 403, json: { error: 'Access denied.' } }))
  await page.goto('/projects')
  const table = page.getByRole('list', { name: 'Apps' })
  await expect(table).toContainText('Pending Project')
  await expect(table).toContainText('Setup pending')
  await expect(table.getByRole('link', { name: 'Pending Project' })).toHaveCount(0)
  await page.goto('/projects/pending')
  await expect(page.getByRole('alert')).toContainText('Access denied.')
  await expect(page.getByLabel('Prompt for Codex',{exact:true})).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Agent', exact: true })).toHaveCount(0)
})

test('only owner sees setup; ready member sees shared project without agent instructions', async ({ page }) => {
  await page.route('**/api/projects/owned', route => route.fulfill({ json: { id: 'owned', name: 'Owned Tool', can_setup: true, can_open: false, setup: { state: 'created', connectedAt: null, activeDeploymentId: null, deployment: null, updateFailed: false } } }))
  await page.route('**/api/projects/ready', route => route.fulfill({ json: { id: 'ready', name: 'Shared Tool', can_setup: false, can_open: true } }))
  await page.goto('/projects/owned')
  await expect(page.getByRole('heading', { name: 'Owned Tool', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Publish' })).toContainText('Not published yet')
  await page.goto('/projects/ready')
  await expect(page.getByRole('heading', { name: 'Shared app', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Publish/ })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Publish' })).toHaveCount(0)
})

const expectedBadges = { created: 'Not published', connected: 'Not published', building: 'Building', ready: 'Live', failed: 'Failed' }

for (const state of ['created','connected','building','ready','failed'] as const) {
 test(`setup renders persisted ${state} state without simulated transitions`, async ({page}) => {
  const connected = state !== 'created'
  await page.route('**/api/projects/setup-test', route => route.fulfill({json: {
   id:'setup-test',name:'Budget Tracker',can_setup:true,can_open:state==='ready',is_ready:state==='ready',
   setup:{state,connectedAt:connected?'2026-11-03T10:00:00Z':null,activeDeploymentId:state==='ready'?'deployment':null,updateFailed:false,
    deployment:['building','ready','failed'].includes(state)?{id:state==='ready'?'deployment':'attempt',version:1,status:state==='ready'?'succeeded':state==='failed'?'failed':'building',startedAt:'2026-11-03T10:00:00Z',finishedAt:null}:null}
  }}))
  await page.goto('/projects/setup-test')
  await expect(page.getByRole('heading',{name:'Budget Tracker',exact:true})).toBeVisible()
  await expect(page.locator('.eli-topbar-title .eli-badge')).toHaveText(expectedBadges[state])
  await expect(page.getByRole('button', { name: /Approve|Connect$/ })).toHaveCount(0)
  if (state === 'building') {
    await page.getByRole('region', { name: 'Publish' }).getByRole('button', { name: 'Building…' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Building version 1' })).toBeVisible()
    await expect(dialog.getByRole('list', { name: 'Publishing steps' }).locator('[aria-current="step"]')).toContainText('Building version 1')
  }
  if (state === 'failed') {
    await expect(page.getByRole('alert')).toContainText('Version 1 didn’t go live.')
  }
  if (state === 'ready') {
    await page.getByRole('tablist', { name: 'Tools' }).getByRole('tab', { name: 'Versions', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Versions' })).toContainText('v1')
    await expect(page.getByRole('region', { name: 'Versions' })).toContainText('Live')
  }
 })
}
test('the setup message needs no app name; the window finds the app the tool creates and follows it to live',async({page})=>{
 let apps:object[]=[]
 let project:object={id:'created-project',name:'New tool',can_setup:true,capabilities:{mcp:true,releaseReview:true,releaseBuild:true,automaticReleaseImage:true},setup:{state:'created',connectedAt:null,activeDeploymentId:null,updateFailed:false,deployment:null}}
 await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text:string)=>{localStorage.setItem('copied',text)}}}))
 await page.route('**/api/platform/overview',route=>route.fulfill({json:{projects:apps}}))
 await page.route('**/api/projects/created-project',route=>route.fulfill({json:project}))
 await page.goto('/projects/new')
 const dialog=page.getByRole('dialog')
 await expect(dialog.getByRole('group',{name:'Message for your AI tool'})).toHaveText('fetch http://127.0.0.1:5173/agent to get me set up with eli Cloud')
 const listed=page.waitForResponse('**/api/platform/overview')
 await dialog.getByRole('button',{name:'Copy message'}).click()
 await listed
 await expect.poll(()=>page.evaluate(()=>localStorage.getItem('copied'))).toBe('fetch http://127.0.0.1:5173/agent to get me set up with eli Cloud')
 await expect(dialog.getByText('Waiting for Claude Code or Codex…')).toBeVisible()

 apps=[{id:'created-project',name:'New tool',can_setup:true}]
 const upload={id:'release',status:'approved',clientName:'Claude Code',fileCount:46,sourceBytes:2048,sourceSha256:'a'.repeat(64),createdAt:new Date().toISOString(),decidedAt:null}
 project={...project,releaseReview:upload,releaseBuild:{status:'building'},releaseJob:{step:'await_build',status:'running',lastError:null},setup:{state:'connected',activeDeploymentId:null,updateFailed:false,deployment:null}}
 const steps=dialog.getByRole('list',{name:'Publishing steps'}).getByRole('listitem')
 await expect(dialog.getByRole('heading',{name:'Building version 1'})).toBeVisible({timeout:10000})
 await expect(steps).toHaveCount(4)
 await expect(steps.nth(0)).toContainText('Connected to Claude Code')
 await expect(steps.nth(1)).toContainText('Upload received · 46 files')
 await expect(steps.nth(2)).toContainText('Building version 1')
 await expect(steps.nth(3)).toContainText('Prepare the preview')
 // Nur der laufende Abschnitt der Spur ist beschriftet und kein Text ragt hinaus.
 const track=dialog.locator('.eli-progress')
 await expect(track).toHaveText('Building')
 expect(await track.locator('.eli-seg').evaluateAll(items=>items.every(item=>item.scrollWidth<=item.clientWidth+1))).toBe(true)
 await page.screenshot({path:'screenshots/publish-building.png'})

 project={...project,releaseJob:{step:'activate_alias',status:'running',lastError:null}}
 await expect(dialog.getByRole('heading',{name:'Preparing version 1'})).toBeVisible({timeout:10000})

 project={...project,releaseBuild:{status:'succeeded'},releaseJob:{step:'activate_alias',status:'done',lastError:null},setup:{state:'ready',activeDeploymentId:'live',updateFailed:false,deployment:{id:'live',version:1,status:'succeeded',startedAt:new Date().toISOString(),finishedAt:new Date().toISOString()}}}
 await expect(dialog.getByRole('heading',{name:'Version 1 is live'})).toBeVisible({timeout:10000})
 await page.screenshot({path:'screenshots/publish-live.png'})
 await dialog.getByRole('link',{name:'See your app'}).click()
 await expect(page).toHaveURL(/projects\/created-project$/)
 await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('the owner clicks through the preview and publishes it', async ({ page }) => {
  const appOrigin = 'https://preview-app.example.test'
  const upload = { id: 'new', version: 2, status: 'ready', releaseId: 'release-two', startedAt: '2026-11-26T17:00:00Z', finishedAt: '2026-11-26T17:00:05Z' }
  const earlier = { ...upload, id: 'old', version: 1, status: 'succeeded', releaseId: 'release-one' }
  let published = false
  const launched: unknown[] = []
  await page.route('**/api/projects/preview-test', route => route.fulfill({ json: {
    id: 'preview-test', name: 'Preview test', can_setup: true, can_preview: true, can_launch: true,
    preview: published ? null : { id: 'new', version: 2 },
    setup: { state: 'ready', activeDeploymentId: published ? 'new' : 'old', updateFailed: false, deployment: null },
    capabilities: { mcp: true, publishing: true, appHosting: true },
    details: { description: null, createdAt: upload.startedAt, runtime: 'running', people: [], activity: [], deployments: [published ? { ...upload, status: 'succeeded' } : upload, earlier] },
  } }))
  await page.route('**/api/projects/preview-test/launch', route => {
    launched.push(route.request().postDataJSON())
    return route.fulfill({ json: { ticket: 'one-time', url: `${appOrigin}/_ssc/launch` } })
  })
  await page.route(`${appOrigin}/**`, route => {
    const isStart = route.request().url().endsWith('/_ssc/launch')
    if (isStart) expect(route.request().postData()).toBe('ticket=one-time')
    const body = route.request().url().endsWith('/about')
      ? '<h1>About page</h1>'
      : '<h1>Start page</h1><a href="/about">About</a>'
    return route.fulfill({ contentType: 'text/html', body })
  })
  await page.route('**/api/projects/preview-test/deployments/new/publish', route => {
    expect(route.request().method()).toBe('POST')
    published = true
    return route.fulfill({ json: { version: 2 } })
  })

  await page.goto('/projects/preview-test')
  const card = page.getByRole('region', { name: 'Republish' })
  await expect(card.getByRole('status')).toContainText('Version 2 is ready to preview')
  const frame = page.frameLocator('iframe[title="Preview of version 2"]')
  await frame.getByRole('link', { name: 'About' }).click()
  await expect(frame.getByRole('heading', { name: 'About page' })).toBeVisible()
  await page.getByRole('button', { name: 'Reload preview' }).click()
  await expect(frame.getByRole('heading', { name: 'Start page' })).toBeVisible()
  expect(launched).toContainEqual({ deploymentId: 'new' })
  expect(published).toBe(false)
  await page.screenshot({ path: 'screenshots/preview-before-publish.png' })

  await card.getByRole('button', { name: 'Republish', exact: true }).click()
  await expect(card.getByRole('status').filter({ hasText: 'Version 2 is live.' })).toBeVisible()
  await expect(page.locator('.eli-topbar-title .eli-badge')).toHaveText('Live')
  expect(published).toBe(true)
  await expect(page.frameLocator('iframe[title="Preview of version 2"]').getByRole('heading', { name: 'Start page' })).toBeVisible()
})

test('setup remains readable on mobile and clears owner instructions on revoked access', async ({page})=>{
 await page.setViewportSize({width:390,height:844})
 let denied=false
 await page.route('**/api/projects/mobile',route=>route.fulfill(denied?{status:403,json:{error:'Access denied.'}}:{json:{id:'mobile',name:'Mobile tool',can_setup:true,setup:{state:'created',connectedAt:null,deployment:null,activeDeploymentId:null,updateFailed:false}}}))
 await page.goto('/projects/mobile')
 await expect(page.getByRole('region',{name:'Publish'})).toBeVisible()
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
 denied=true
 await expect(page.getByRole('alert')).toHaveText('Access denied.',{timeout:10000})
 await expect(page.getByRole('region',{name:'Publish'})).toHaveCount(0)
})

test('settings list the connected AI tools and remove only the selected one',async({page})=>{
 let removed=false
 await page.route('**/api/connect/agents',route=>route.fulfill({json:{agents:[
  ...(removed?[]:[{id:'one',clientName:'Codex',createdAt:'2026-11-03T10:00:00Z',lastUsedAt:null}]),
  {id:'two',clientName:'Claude Code',createdAt:'2026-11-03T10:00:00Z',lastUsedAt:'2026-11-04T10:00:00Z'},
 ]}}))
 await page.route('**/api/connect/agents/one/revoke',route=>{expect(route.request().headers()['x-csrf-token']).toBe('test-token');removed=true;return route.fulfill({json:{revoked:true}})})
 await page.goto('/settings')
 const tools=page.getByRole('list',{name:'Connected AI tools'})
 await tools.getByRole('listitem').filter({hasText:'Codex'}).getByRole('button',{name:'Remove'}).click()
 await expect(tools.getByRole('listitem')).toHaveCount(1)
 await expect(tools).toContainText('Claude Code')
})

test('a ticket link shows the code and grants access only after the owner allows it',async({page})=>{
 let decision:unknown
 await page.route('**/api/connect/login-request?*',route=>route.fulfill({json:{clientName:'Claude Code',userCode:'ABCD-2345'}}))
 await page.route('**/api/connect/login-request',route=>{expect(route.request().headers()['x-csrf-token']).toBe('test-token');decision=route.request().postDataJSON();return route.fulfill({json:{status:'authorized'}})})
 await page.goto('/connect/approve?request=abc')
 await expect(page.getByText('ABCD-2345')).toBeVisible()
 await expect(page.getByText('operator@example.test')).toBeVisible()
 await page.getByRole('button',{name:'Allow access'}).click()
 await expect(page.getByRole('status')).toContainText('Your AI tool is connected')
 expect(decision).toEqual({request:'abc',approve:true})
})

test('the OAuth consent page sends the choice with the request and returns to the tool',async({page})=>{
 let decision:unknown
 await page.route('**/api/connect/authorization?*',route=>route.fulfill({json:{clientName:'Codex',redirectHost:'127.0.0.1:5000'}}))
 await page.route('**/api/connect/authorization',route=>{decision=route.request().postDataJSON();return route.fulfill({json:{redirectTo:'http://127.0.0.1:5173/projects?code=done'}})})
 await page.goto('/connect/authorize?client_id=c1&state=s1')
 await expect(page.getByText('127.0.0.1:5000')).toBeVisible()
 await page.getByRole('button',{name:'Allow access'}).click()
 await expect(page).toHaveURL(/projects\?code=done$/)
 expect(decision).toEqual({params:{client_id:'c1',state:'s1'},approve:true})
})

test('project list refreshes a disconnected status without reloading',async({page})=>{
 let connected=true
 await page.route('**/api/platform/overview',r=>r.fulfill({json:{projects:[{id:'disconnect-test',name:'Connection status test',owner_user_id:'internal-id',can_setup:true,access_status:'enabled',setup_state:connected?'connected':'disconnected'}]}}))
 await page.goto('/projects')
 const tile=page.getByRole('list',{name:'Apps'}).getByRole('listitem').filter({hasText:'Connection status test'})
 await expect(tile).toContainText('Not live yet')
 await expect(tile.getByText('Connected',{exact:true})).toBeVisible()
 connected=false
 await expect(tile.getByText('Disconnected',{exact:true})).toBeVisible({timeout:10000})
 await expect(tile.getByText('Connected',{exact:true})).toHaveCount(0)
})

test('the publish window offers a message that names the app and the approval hints, without an approval step',async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text:string)=>{localStorage.setItem('copied',text)}}}))
 await page.route('**/api/projects/direct',r=>r.fulfill({json:{id:'direct',name:'Direct project',can_setup:true,setup:{state:'created',connectedAt:null,activeDeploymentId:null,deployment:null,updateFailed:false}}}))
 await page.goto('/projects/direct?mcpRequest=old-request')
 await expect(page.getByRole('button',{name:'Approve connection',exact:true})).toHaveCount(0)
 await page.getByRole('region',{name:'Publish'}).getByRole('button',{name:'Publish',exact:true}).click()
 const dialog=page.getByRole('dialog')
 await dialog.getByRole('button',{name:'Copy message'}).click()
 await expect.poll(()=>page.evaluate(()=>localStorage.getItem('copied'))).toBe('fetch http://127.0.0.1:5173/agent and deploy this app to my eli Cloud project "Direct project" (project id direct)')
 // --full-auto wäre bei Codex falsch (kein Netzwerk).
 await dialog.getByText('Stuck?').click()
 await expect(dialog.getByText("codex -a never -c 'sandbox_workspace_write.network_access=true'")).toBeVisible()
 await expect(dialog.getByText('claude --allowedTools "Bash(curl *)" "Bash(node *)"')).toBeVisible()
})

test('a blocked clipboard keeps the message visible for copying by hand',async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw new Error('blocked')}}}))
 await page.route('**/api/projects/manual',r=>r.fulfill({json:{id:'manual',name:'Manual copy',can_setup:true,setup:{state:'created',connectedAt:null,activeDeploymentId:null,deployment:null,updateFailed:false}}}))
 await page.goto('/projects/manual')
 await page.getByRole('region',{name:'Publish'}).getByRole('button',{name:'Publish',exact:true}).click()
 const dialog=page.getByRole('dialog')
 await dialog.getByRole('button',{name:'Copy message'}).click()
 await expect(dialog.getByRole('alert')).toContainText('Select the message')
 await expect(dialog.getByRole('group',{name:'Message for your AI tool'})).toContainText('project id manual')
})

test('an uploaded release shows its progress and a failure reason, and offers a message for the next version', async ({ page }) => {
  const releaseReview = { id: 'release-one', status: 'approved', clientName: 'Codex', fileCount: 5, sourceBytes: 2048, sourceSha256: 'a'.repeat(64), createdAt: '2026-11-05T20:00:00Z', decidedAt: '2026-11-05T20:00:00Z' }
  let releaseJob: object = { step: 'ensure_resources', status: 'queued', lastError: null }
  await page.route('**/api/projects/release-test', route => route.fulfill({ json: {
    id: 'release-test', name: 'Release test', can_setup: true,
    setup: { state: 'connected', activeDeploymentId: null, deployment: null, updateFailed: false },
    capabilities: { mcp: true, releaseReview: true, releaseBuild: true, automaticReleaseImage: true, publishing: true, appHosting: false },
    releaseReview, releaseBuild: null, releaseJob,
  } }))
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (text: string) => localStorage.setItem('release-prompt', text) },
  }))

  await page.goto('/projects/release-test')
  const card = page.getByRole('region', { name: 'Publish' })
  await expect(card.getByRole('status')).toContainText('Building version 1')
  await expect(page.getByRole('button', { name: /Approve|Decline/ })).toHaveCount(0)
  await card.getByRole('button', { name: 'Building' }).click()
  await expect(page.getByRole('dialog').getByRole('list', { name: 'Publishing steps' })).toContainText('Upload received · 5 files')
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

  // Scheitert die Veröffentlichung, steht der Grund auf der Seite.
  releaseJob = { step: 'await_build', status: 'dead', lastError: 'The health check failed' }
  await expect(page.getByRole('alert').filter({ hasText: 'The health check failed' })).toBeVisible({ timeout: 10_000 })
  await expect(page.locator('.eli-topbar-title .eli-badge')).toHaveText('Failed')

  // Für eine neue Version gibt es eine Nachricht, die die App nennt.
  await page.getByRole('button', { name: 'Copy publish message' }).click()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('release-prompt'))).toContain('project id release-test')
})

test('an uploaded release without automatic builds can be started by hand', async ({ page }) => {
  const releaseReview = { id: 'release-two', status: 'approved', clientName: 'Codex', fileCount: 3, sourceBytes: 1024, sourceSha256: 'b'.repeat(64), createdAt: '2026-11-10T10:00:00Z', decidedAt: '2026-11-10T10:00:00Z' }
  let started = false
  await page.route('**/api/projects/manual-build', route => route.fulfill({ json: {
    id: 'manual-build', name: 'Manual build', can_setup: true,
    setup: { state: 'connected', activeDeploymentId: null, deployment: null, updateFailed: false },
    capabilities: { mcp: true, releaseReview: true, releaseBuild: true, publishing: false, appHosting: false },
    releaseReview, releaseBuild: started ? { status: 'building' } : null,
  } }))
  await page.route('**/api/projects/manual-build/releases/release-two/build', route => {
    expect(route.request().headers()['x-csrf-token']).toBe('test-token')
    started = true
    return route.fulfill({ json: { started: true } })
  })

  await page.goto('/projects/manual-build')
  await expect(page.getByRole('region', { name: 'Publish' })).toContainText('waiting for the build')
  // Solange kein Build läuft, führt der Publish-Knopf zum Stand des Uploads.
  await page.getByRole('region', { name: 'Publish' }).getByRole('button', { name: 'Publish', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Start build' }).click()
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Building version 1' })).toBeVisible()
})

test('Open app posts the launch ticket in a new tab and keeps the shared page open', async ({ page, context }) => {
  const projectId = '2631a6aa-7785-43a1-a24f-7d40abbd8c26'
  const sharedPath = `/shared/${projectId}`
  const launchUrl = 'http://ssc-app.localhost:5180/_ssc/launch'
  await page.route(`**/api/projects/${projectId}`, route => route.fulfill({
    json: { id: projectId, name: 'Shared App', is_ready: true, can_launch: true, can_setup: false },
  }))
  await page.route(`**/api/projects/${projectId}/launch`, route => route.fulfill({
    json: { ticket: 'test-ticket', url: launchUrl },
  }))
  await context.route(launchUrl, async route => {
    expect(route.request().method()).toBe('POST')
    expect(route.request().headers().origin).toBe('http://127.0.0.1:5173')
    expect(route.request().postData()).toBe('ticket=test-ticket')
    await route.fulfill({ contentType: 'text/html', body: '<h1>App content</h1>' })
  })

  await page.goto(sharedPath)
  const [appTab] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('button', { name: 'Open app' }).click(),
  ])
  await expect(appTab.getByRole('heading', { name: 'App content' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(sharedPath + '$'))
  await expect(page.getByRole('button', { name: 'Open app' })).toBeEnabled()
  expect(await appTab.evaluate(() => window.opener)).toBeNull()
})

test('delete is not offered in the project list, only on the project page', async ({ page }) => {
  await page.route('**/api/platform/overview', route => route.fulfill({ json: { projects: [{ id: 'project-id', name: 'Billing', owner_user_id: 'internal-id', can_setup: true, can_share: true, can_delete: true, access_status: 'enabled', observed_runtime_state: 'unknown' }] } }))
  await page.goto('/projects')
  await expect(page.getByRole('list', { name: 'Apps' }).getByRole('link', { name: 'Billing' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Delete/ })).toHaveCount(0)
})

test('owner deletes a project only after typing its name, and the project stays until AWS is empty', async ({ page }) => {
  let deletionRequested = false
  let deletionDone = false
  const created = { state: 'created', connectedAt: null, activeDeploymentId: null, deployment: null, updateFailed: false }
  await page.route('**/api/projects/project-id', async route => {
    if (route.request().method() === 'DELETE') {
      expect(route.request().headers()['x-csrf-token']).toBe('test-token')
      expect(route.request().postDataJSON()).toEqual({ confirmName: 'Billing' })
      deletionRequested = true
      await route.fulfill({ status: 202, json: { projectId: 'project-id', status: 'deleting' } })
      return
    }
    if (deletionDone) {
      await route.fulfill({ status: 403, json: { error: 'Access denied.' } })
      return
    }
    await route.fulfill({ json: deletionRequested
      ? { id: 'project-id', name: 'Billing', access_status: 'deleting', can_setup: false, can_open: false, is_ready: false, deletion: { status: 'queued', attemptCount: 1, lastError: 'AccessDenied: iam:GetRole', nextAttemptAt: null } }
      : { id: 'project-id', name: 'Billing', access_status: 'enabled', can_setup: true, can_delete: true, can_open: false, is_ready: false, setup: created } })
  })
  await page.route('**/api/projects/project-id/deletion', async route => {
    if (deletionDone) await route.fulfill({ status: 204 })
    else await route.fulfill({ json: { status: 'queued', attemptCount: 1, lastError: 'AccessDenied: iam:GetRole', nextAttemptAt: null } })
  })
  await page.goto('/projects/project-id?tab=settings')
  await page.getByRole('button', { name: 'Delete app', exact: true }).click()

  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('cannot be undone')
  await expect(dialog).toContainText('Every cloud resource created for this app is deleted automatically')
  const confirm = dialog.getByRole('button', { name: 'Delete app permanently' })
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel(/Type the app name/).fill('billing')
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel(/Type the app name/).fill('Billing')
  await expect(confirm).toBeEnabled()
  await confirm.click()

  // Das Projekt bleibt sichtbar. Der Fehler steht im Logs-Tab und nicht auf der Übersicht.
  await expect(page.getByText('This app is being deleted')).toBeVisible()
  await expect(page.getByText('AccessDenied: iam:GetRole')).toHaveCount(0)
  await page.getByRole('navigation', { name: 'App views' }).getByRole('button', { name: 'Logs', exact: true }).click()
  await expect(page.getByText('AccessDenied: iam:GetRole')).toBeVisible()

  // Erst bei 204 verlässt die Oberfläche das Projekt.
  deletionDone = true
  await expect(page).toHaveURL(/\/projects$/, { timeout: 15000 })
})

test('a shared project offers no delete button to someone who is not the owner', async ({ page }) => {
  await page.route('**/api/platform/overview', route => route.fulfill({ json: { projects: [{ id: 'shared-id', name: 'Shared app', can_open: true, can_delete: false, access_status: 'enabled', observed_runtime_state: 'unknown' }] } }))
  await page.goto('/projects')
  await expect(page.getByRole('list', { name: 'Apps' }).getByText('Shared app')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Delete/ })).toHaveCount(0)
})

test('platform admin opens any project, deletes it in Settings and can retry a failed deletion', async ({ page }) => {
  await page.route('**/api/platform/me', route => route.fulfill({ json: { id: 'admin-id', email: 'admin@example.test', displayName: 'Admin', platformRole: 'platform_admin', status: 'active' } }))
  let retried = false
  await page.route('**/api/admin/projects', route => route.fulfill({ json: { items: [
    { id: 'foreign-id', name: 'Foreign app', access_status: 'enabled', observed_runtime_state: 'unknown' },
    { id: 'stuck-id', name: 'Stuck app', access_status: 'deleting', deletion_status: 'failed', deletion_error: 'AccessDeniedException: not allowed' },
  ], nextCursor: null } }))
  await page.route('**/api/admin/projects/stuck-id/deletion/retry', async route => {
    expect(route.request().method()).toBe('POST')
    retried = true
    await route.fulfill({ json: { projectId: 'stuck-id', status: 'deleting' } })
  })
  let deleteBody: unknown = null
  await page.route('**/api/projects/foreign-id', async route => {
    if (route.request().method() === 'DELETE') {
      deleteBody = route.request().postDataJSON()
      await route.fulfill({ status: 202, json: { projectId: 'foreign-id', status: 'deleting' } })
      return
    }
    await route.fulfill({ json: { id: 'foreign-id', name: 'Foreign app', access_status: 'enabled', can_setup: false, can_open: false, can_delete: true, is_admin_view: true, is_ready: false } })
  })
  await page.route('**/api/projects/stuck-id', route => route.fulfill({ json: { id: 'stuck-id', name: 'Stuck app', access_status: 'deleting', can_setup: false, can_open: false, can_delete: false, is_admin_view: true, is_ready: false, deletion: { status: 'failed', attemptCount: 10, lastError: 'AccessDeniedException: not allowed', nextAttemptAt: null } } }))

  // Die Projektliste zeigt keinen Fehlertext und keinen Delete-Button, aber jedes Projekt lässt sich öffnen.
  await page.goto('/projects')
  await expect(page.getByText('AccessDeniedException: not allowed')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Delete/ })).toHaveCount(0)

  // Ein hängender Abbau: Fehler im Logs-Tab, Neustart durch den Admin.
  await page.getByRole('list', { name: 'Apps' }).getByRole('link', { name: 'Stuck app' }).click()
  await page.getByRole('navigation', { name: 'App views' }).getByRole('button', { name: 'Logs', exact: true }).click()
  await expect(page.getByText('AccessDeniedException: not allowed')).toBeVisible()
  await page.getByRole('button', { name: 'Retry deletion' }).click()
  await expect.poll(() => retried).toBe(true)

  // Löschen eines fremden Projekts im Settings-Tab.
  await page.goto('/projects/foreign-id')
  await page.getByRole('navigation', { name: 'App views' }).getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Delete app', exact: true }).click()
  await page.getByLabel(/Type the app name/).fill('Foreign app')
  await page.getByRole('button', { name: 'Delete app permanently' }).click()
  await expect.poll(() => deleteBody).toEqual({ confirmName: 'Foreign app' })
})
