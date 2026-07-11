import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import { client } from '../api/generated/client.gen'

// Without vitest globals, RTL cannot auto-register its cleanup hook.
afterEach(cleanup)

// Node's fetch rejects relative URLs, so give the generated client an
// absolute base for tests (requests are stubbed; the host never resolves).
client.setConfig({ baseUrl: 'http://test' })
