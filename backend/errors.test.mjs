import { test } from 'node:test'
import assert from 'node:assert/strict'
import { COGNITO_ERROR_RESPONSES, fail, isExpectedError, resolveErrorResponse } from './errors.mjs'

test('fail attaches a status to a real Error', () => {
  const error = fail(404, 'Not found.')
  assert.ok(error instanceof Error)
  assert.equal(error.status, 404)
  assert.equal(error.message, 'Not found.')
})

test('a known Cognito error name is expected and resolves to its fixed response', () => {
  const error = Object.assign(new Error('ignored SDK message'), { name: 'NotAuthorizedException' })
  assert.equal(isExpectedError(error), true)
  assert.deepEqual(resolveErrorResponse(error), COGNITO_ERROR_RESPONSES.NotAuthorizedException)
})

test('an error with its own client status is expected and keeps its own message', () => {
  const error = fail(400, 'Enter a valid email address.')
  assert.equal(isExpectedError(error), true)
  assert.deepEqual(resolveErrorResponse(error), [400, 'Enter a valid email address.'])
})

test('an error with a 5xx status is not expected and collapses to the fixed 503', () => {
  const error = fail(500, 'internal detail that must not reach the client')
  assert.equal(isExpectedError(error), false)
  assert.deepEqual(resolveErrorResponse(error), [503, 'The service is temporarily unavailable. Please try again.'])
})

test('a plain unrecognised error (e.g. a database failure) is not expected and collapses to 503', () => {
  const error = Object.assign(new Error('permission denied for table projects'), { code: '42501' })
  assert.equal(isExpectedError(error), false)
  const [status, message] = resolveErrorResponse(error)
  assert.equal(status, 503)
  assert.doesNotMatch(message, /permission denied/)
})
