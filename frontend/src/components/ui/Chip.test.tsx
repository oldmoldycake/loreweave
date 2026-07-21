import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Chip } from './Chip'

describe('Chip', () => {
  it('interactive chip is a pressable button', async () => {
    const onClick = vi.fn()
    render(
      <Chip selected onClick={onClick}>
        Character
      </Chip>,
    )
    const chip = screen.getByRole('button', { name: 'Character' })
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(chip)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('read-only chip is not a button', () => {
    render(<Chip>ancient</Chip>)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByText('ancient')).toBeInTheDocument()
  })

  it('disabled button-variant chip gets the disabled attr and dimmed styling', () => {
    render(
      <Chip onClick={vi.fn()} disabled>
        Hidden from public
      </Chip>,
    )
    const chip = screen.getByRole('button', { name: 'Hidden from public' })
    expect(chip).toBeDisabled()
    expect(chip.className).toContain('disabled:opacity-50')
    expect(chip.className).toContain('disabled:pointer-events-none')
  })

  it('span-variant chip ignores the disabled prop entirely', () => {
    render(<Chip disabled>ancient</Chip>)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    const chip = screen.getByText('ancient')
    expect(chip.tagName).toBe('SPAN')
    expect(chip).not.toHaveAttribute('disabled')
  })

  it('without onRemove, renders no remove button (backward compatible)', () => {
    render(<Chip>ancient</Chip>)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('with onRemove, renders a focusable remove button with a derived accessible name', async () => {
    const onRemove = vi.fn()
    render(<Chip onRemove={onRemove}>Alice</Chip>)
    const removeBtn = screen.getByRole('button', { name: 'Remove Alice' })
    await userEvent.click(removeBtn)
    expect(onRemove).toHaveBeenCalledOnce()
  })

  it('removeLabel overrides the derived accessible name', () => {
    render(
      <Chip onRemove={vi.fn()} removeLabel="Remove tag">
        Alice
      </Chip>,
    )
    expect(screen.getByRole('button', { name: 'Remove tag' })).toBeInTheDocument()
  })

  it('remove button respects the disabled prop', () => {
    const onRemove = vi.fn()
    render(
      <Chip onRemove={onRemove} disabled>
        Alice
      </Chip>,
    )
    const removeBtn = screen.getByRole('button', { name: 'Remove Alice' })
    expect(removeBtn).toBeDisabled()
  })

  it('clicking remove does not trigger the chip onClick, and the two buttons are siblings (not nested)', async () => {
    const onClick = vi.fn()
    const onRemove = vi.fn()
    render(
      <Chip onClick={onClick} onRemove={onRemove}>
        Alice
      </Chip>,
    )
    const labelBtn = screen.getByRole('button', { name: 'Alice' })
    const removeBtn = screen.getByRole('button', { name: 'Remove Alice' })
    // Guards against invalid DOM nesting (<button> inside <button>), which
    // React 19 flags as a hydration error: the remove button's nearest
    // ancestor button must be itself, not the label button.
    expect(removeBtn.closest('button')).toBe(removeBtn)
    expect(labelBtn.contains(removeBtn)).toBe(false)
    await userEvent.click(removeBtn)
    expect(onRemove).toHaveBeenCalledOnce()
    expect(onClick).not.toHaveBeenCalled()

    await userEvent.click(labelBtn)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('disabled remove button does not invoke onRemove when clicked', async () => {
    const onRemove = vi.fn()
    render(
      <Chip onRemove={onRemove} disabled>
        Alice
      </Chip>,
    )
    const removeBtn = screen.getByRole('button', { name: 'Remove Alice' })
    expect(removeBtn).toBeDisabled()
    await userEvent.click(removeBtn)
    expect(onRemove).not.toHaveBeenCalled()
  })
})
