import { client } from './generated/client.gen'

// Same-origin API. The custom header satisfies the backend's CSRF check on
// mutating requests; cookies ride along automatically on same-origin fetches.
client.setConfig({
  baseUrl: '/',
  headers: { 'X-Requested-With': 'XMLHttpRequest' },
})
