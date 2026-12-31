export function errorDetail(error: unknown, fallback = 'Something went wrong'): string {
  if (
    error !== null &&
    typeof error === 'object' &&
    'detail' in error &&
    typeof error.detail === 'string'
  ) {
    return error.detail
  }
  return fallback
}

export function isNotFound(error: unknown): boolean {
  return (
    error !== null && typeof error === 'object' && 'status' in error && error.status === 404
  )
}

/** Whether the server refused because nobody is logged in, or not anymore. */
export function isLoggedOut(error: unknown): boolean {
  return (
    error !== null && typeof error === 'object' && 'status' in error && error.status === 401
  )
}
