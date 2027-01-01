import { describe, expect, it } from 'vitest'
import { MemoryRouter } from 'react-router'
import { render, screen } from '@testing-library/react'
import type { PublicWorldOut } from '../../api/generated/types.gen'
import { PublicWorldContext } from './publicWorld'
import PublicNotFound from './PublicNotFound'

const HEADING = "This page doesn't exist — or you don't have access."

const WORLD: PublicWorldOut = {
  name: 'Aria',
  slug: 'aria',
  description: '',
  mood: 'ember',
  entity_count: 0,
  types: [],
  tags: [],
  calendar: null,
  cover_version: null,
}

function renderPublicNotFound() {
  return render(
    <MemoryRouter>
      <PublicWorldContext.Provider value={WORLD}>
        <PublicNotFound />
      </PublicWorldContext.Provider>
    </MemoryRouter>,
  )
}

describe('PublicNotFound', () => {
  it('renders the pinned heading and a link back to the current public world', () => {
    renderPublicNotFound()
    expect(screen.getByRole('heading', { name: HEADING })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to Aria' })).toHaveAttribute('href', '/p/aria')
  })
})
