import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IconWorld } from '@tabler/icons-react'
import { Button } from './Button'
import { EmptyState } from './EmptyState'

describe('EmptyState', () => {
  it('renders the dashed frame with a decorative icon and real copy text', () => {
    const { container } = render(
      <EmptyState icon={IconWorld}>No worlds yet — name one below and start weaving.</EmptyState>,
    )
    const frame = container.firstElementChild!
    expect(frame.className).toContain('rounded')
    expect(frame.className).toContain('border-dashed')
    expect(frame.className).toContain('border-hairline')
    expect(frame.className).toContain('px-6')
    expect(frame.className).toContain('py-10')
    expect(frame.className).toContain('text-center')

    const icon = frame.querySelector('svg')!
    expect(icon).toHaveAttribute('aria-hidden', 'true')
    expect(icon).toHaveAttribute('width', '28')
    expect(icon.getAttribute('class')).toContain('text-ink-faint')

    const copy = screen.getByText('No worlds yet — name one below and start weaving.')
    expect(copy.tagName).toBe('P')
    expect(copy.className).toContain('text-sm')
    expect(copy.className).toContain('text-ink-muted')
  })

  it('renders no action affordance when none is passed', () => {
    render(<EmptyState icon={IconWorld}>Nothing here yet.</EmptyState>)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('renders a provided action slot, e.g. a Button', async () => {
    const onClick = vi.fn()
    render(
      <EmptyState
        icon={IconWorld}
        action={
          <Button icon={IconWorld} onClick={onClick}>
            Add map
          </Button>
        }
      >
        No maps yet — upload a map image.
      </EmptyState>,
    )
    const action = screen.getByRole('button', { name: 'Add map' })
    await userEvent.click(action)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('merges caller className onto the container for layout overrides', () => {
    const { container } = render(
      <EmptyState icon={IconWorld} className="absolute inset-x-0 top-1/3 mx-auto max-w-sm">
        Nothing to weave yet.
      </EmptyState>,
    )
    expect(container.firstElementChild!.className).toContain('max-w-sm')
  })
})
