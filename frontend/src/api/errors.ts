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
