import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Callout } from './Callout'

describe('Callout', () => {
  it('renders the tinted panel chrome around its children', () => {
    const { container } = render(<Callout>3 selected</Callout>)
    const panel = container.firstElementChild!
    expect(panel.className).toContain('rounded')
    expect(panel.className).toContain('border')
    expect(panel.className).toContain('border-primary/40')
    expect(panel.className).toContain('bg-primary/10')
    expect(panel.className).toContain('p-3')

    expect(screen.getByText('3 selected')).toBeInTheDocument()
  })

  it('merges caller className onto the container for layout overrides', () => {
    const { container } = render(<Callout className="space-y-2">content</Callout>)
    expect(container.firstElementChild!.className).toContain('space-y-2')
  })

  it('renders arbitrary children, e.g. mixed controls and text', () => {
    render(
      <Callout>
        <span>label</span>
        <button>action</button>
      </Callout>,
    )
    expect(screen.getByText('label')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'action' })).toBeInTheDocument()
  })
})
