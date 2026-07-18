import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import App from '../App'
import { renderWithProviders } from '../test/helpers'
import NotFoundPage from './NotFoundPage'

const HEADING = "This page doesn't exist — or you don't have access."

describe('NotFoundPage', () => {
  it('renders the not-found heading and a link back to worlds', () => {
    renderWithProviders(<NotFoundPage />)
    expect(screen.getByRole('heading', { name: HEADING })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to your worlds' })).toHaveAttribute('href', '/')
  })
})

describe('catch-all routing', () => {
  it('renders NotFoundPage for an unknown path reached through the private app tree', () => {
    renderWithProviders(<App />, { route: '/worlds/does-not-exist/bogus-tab' })
    expect(screen.getByRole('heading', { name: HEADING })).toBeInTheDocument()
  })
})
