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
})
