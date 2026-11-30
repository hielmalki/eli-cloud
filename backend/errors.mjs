// The one place that defines what an application error looks like and how it
// maps to an HTTP response. Previously `fail` was copied identically into five
// files; every route and service now imports it from here instead.
export const fail = (status, message) => Object.assign(new Error(message), { status })

// A Cognito SDK error name maps to a fixed status and a fixed, user-facing message.
// Built once at module load — the object used to be re-allocated on every error response.
export const COGNITO_ERROR_RESPONSES = {
  NotAuthorizedException: [401, 'The email, password, or sign-in session is invalid.'],
  UserNotFoundException: [401, 'The email, password, or sign-in session is invalid.'],
  CodeMismatchException: [400, 'The code is incorrect. Please try again.'],
  EnableSoftwareTokenMFAException: [400, 'The code is incorrect. Please try again.'],
  ExpiredCodeException: [400, 'The code has expired. Please request a new one.'],
  InvalidPasswordException: [400, 'The password does not meet the account password requirements.'],
  PasswordHistoryPolicyViolationException: [400, 'Choose a password you have not used before.'],
  PasswordResetRequiredException: [400, 'Reset your password before signing in.'],
  UserNotConfirmedException: [403, 'Contact your administrator to activate your account.'],
  TooManyRequestsException: [429, 'Too many attempts. Please wait before trying again.'],
  LimitExceededException: [429, 'Too many attempts. Please try again later.'],
  UnsupportedChallenge: [400, 'This sign-in method needs administrator configuration.'],
}

// True for an error whose shape is already known and safe: a recognised Cognito error,
// or any other error that already carries its own client (4xx) status. False for
// anything else — a bug, a database failure, a missing AWS permission — which is worth
// a full log entry with a stack trace.
export function isExpectedError(error) {
  return Boolean(COGNITO_ERROR_RESPONSES[error.name]) || (typeof error.status === 'number' && error.status < 500)
}

// Resolves an error to the [status, message] pair sent to the client. Unknown errors
// collapse to a fixed 503 so SDK messages, database errors and stack traces never
// reach the browser — only the log sees those, through isExpectedError above.
export function resolveErrorResponse(error) {
  if (COGNITO_ERROR_RESPONSES[error.name]) return COGNITO_ERROR_RESPONSES[error.name]
  if (typeof error.status === 'number' && error.status < 500) return [error.status, error.message]
  return [503, 'The service is temporarily unavailable. Please try again.']
}
