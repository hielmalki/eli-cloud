import assert from 'node:assert/strict'
import test from 'node:test'
import { ReleaseBuilds, buildErrorDetail, describeBuildFailure } from './releaseBuilds.mjs'

test('names the first phase that did not succeed, with its message', () => {
  const remote = {
    buildStatus: 'FAILED',
    phases: [
      { phaseType: 'SUBMITTED', phaseStatus: 'SUCCEEDED' },
      { phaseType: 'DOWNLOAD_SOURCE', phaseStatus: 'FAILED', contexts: [{ message: 'AccessDenied' }] },
    ],
  }

  assert.deepEqual(describeBuildFailure(remote, false), { phase: 'DOWNLOAD_SOURCE', message: 'AccessDenied' })
})

test('uses the phase status when CodeBuild gives no message', () => {
  const remote = { buildStatus: 'FAILED', phases: [{ phaseType: 'INSTALL', phaseStatus: 'FAILED' }] }

  assert.deepEqual(describeBuildFailure(remote, false), { phase: 'INSTALL', message: 'FAILED' })
})

test('reports a successful build without a digest', () => {
  const remote = { buildStatus: 'SUCCEEDED', phases: [{ phaseType: 'BUILD', phaseStatus: 'SUCCEEDED' }] }

  assert.equal(describeBuildFailure(remote, false).phase, 'BUILD')
})

test('the build error detail keeps the reason and drops agent lines and duplicates', () => {
  const detail = buildErrorDetail([
    '#3 DONE 0.1s\n',
    'ERROR: failed to build: failed to solve: requested experimental feature mergeop has been disabled\n',
    '[Container] 2026/11/24 14:46:30.170402 Command did not exit successfully docker buildx build exit status 1\n',
    'npm ERR! missing script: build\nnpm ERR! missing script: build\n',
  ])

  assert.equal(
    detail,
    'ERROR: failed to build: failed to solve: requested experimental feature mergeop has been disabled | npm ERR! missing script: build',
  )
})

test('the build error detail is short and empty without error lines', () => {
  assert.equal(buildErrorDetail(['#1 DONE 1.0s\n', 'all fine\n']), null)
  assert.ok(buildErrorDetail(['error: ' + 'x'.repeat(2000)]).length <= 500)
})

test('a failed BUILD phase carries the lines from the log, and an unreadable log changes nothing', async () => {
  const remote = {
    id: 'p:b1',
    buildComplete: true,
    buildStatus: 'FAILED',
    phases: [{ phaseType: 'BUILD', phaseStatus: 'FAILED', contexts: [{ message: 'Error while executing command' }] }],
    logs: { groupName: '/aws/codebuild/x', streamName: 's' },
  }
  const reachable = { send: async () => ({ events: [{ message: 'npm ERR! missing script: build\n' }] }) }
  const unreachable = { send: async () => { throw new Error('AccessDenied') } }

  assert.equal(await new ReleaseBuilds({}, { region: 'eu-central-1' }, {}, { logs: reachable }).readBuildErrors(remote, 'r1'), 'npm ERR! missing script: build')
  assert.equal(await new ReleaseBuilds({}, { region: 'eu-central-1' }, {}, { logs: unreachable }).readBuildErrors(remote, 'r1'), null)
})
