import { client } from './generated/client.gen'

// Same-origin API. The custom header satisfies the backend's CSRF check on
// mutating requests; cookies ride along automatically on same-origin fetches.
client.setConfig({
  baseUrl: '/',
  headers: { 'X-Requested-With': 'XMLHttpRequest' },
})

// The client throws what the server said, without the status. `isLoggedOut`
// needs that too.
client.interceptors.error.use((error, response) => {
  if (!response || response.ok) return error
  return { ...(typeof error === 'object' ? error : null), status: response.status }
})
