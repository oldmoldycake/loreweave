import { expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'

vi.mock('./App.tsx', () => ({
  default: function Broken() {
    throw new Error('boom')
  },
}))

it("shows our error page instead of the router's, whatever breaks", async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  document.body.innerHTML = '<div id="root"></div>'
  await import('./main')
  expect(await screen.findByRole('heading', { name: 'Something went wrong.' })).toBeInTheDocument()
  expect(log).toHaveBeenCalled()
  log.mockRestore()
})
