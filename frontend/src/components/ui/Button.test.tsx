import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { IconPlus } from '@tabler/icons-react'
import { Button, LinkButton } from './Button'

describe('Button', () => {
  it('renders an icon before the label and keeps click behavior', async () => {
    const onClick = vi.fn()
    render(
      <Button icon={IconPlus} onClick={onClick}>
        New entity
      </Button>,
    )
    const btn = screen.getByRole('button', { name: 'New entity' })
    expect(btn.querySelector('svg')).toBeInTheDocument()
    await userEvent.click(btn)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('carries the focus-visible outline standard', () => {
    render(<Button>Save</Button>)
    expect(screen.getByRole('button').className).toContain('focus-visible:outline-primary')
  })

  it('sm size renders tighter padding', () => {
    render(<Button size="sm">Small</Button>)
    expect(screen.getByRole('button').className).toContain('px-2.5')
  })

  it('secondary variant renders an outline style', () => {
    render(<Button variant="secondary">Cancel</Button>)
    const btn = screen.getByRole('button', { name: 'Cancel' })
    expect(btn.className).toContain('border-hairline')
    expect(btn.className).toContain('hover:border-primary/50')
  })
})

describe('LinkButton', () => {
  it('renders a link styled like a button', () => {
    render(
      <MemoryRouter>
        <LinkButton to="/register" variant="primary">
          Create account
        </LinkButton>
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: 'Create account' })
    expect(link).toHaveAttribute('href', '/register')
    expect(link.className).toContain('bg-primary')
  })
})
