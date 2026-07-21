import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { PageError } from './PageError'

describe('PageError', () => {
  it('renders the default heading, the message, and a link back to worlds', () => {
    render(
      <MemoryRouter>
        <PageError message="World not found" />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument()
    expect(screen.getByText('World not found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to your worlds' })).toHaveAttribute('href', '/')
  })

  it('renders a custom heading when one is passed', () => {
    render(
      <MemoryRouter>
        <PageError heading="Entity not found" message="It may have been deleted." />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Entity not found' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Something went wrong' })).not.toBeInTheDocument()
  })

  it('renders a custom recovery action when one is passed', () => {
    render(
      <MemoryRouter>
        <PageError message="Could not load settings" action={{ label: 'Back to Aria', to: '/worlds/w1' }} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: 'Back to Aria' })).toHaveAttribute('href', '/worlds/w1')
    expect(screen.queryByRole('link', { name: 'Back to your worlds' })).not.toBeInTheDocument()
  })

  it('renders inside a Card with the font-display heading treatment', () => {
    const { container } = render(
      <MemoryRouter>
        <PageError message="World not found" />
      </MemoryRouter>,
    )
    const card = container.querySelector('.border-hairline.bg-surface')
    expect(card).not.toBeNull()
    const heading = screen.getByRole('heading', { name: 'Something went wrong' })
    expect(heading.className).toContain('font-display')
    expect(card).toContainElement(heading)
  })
})
