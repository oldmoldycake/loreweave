import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Checkbox } from './Checkbox'

describe('Checkbox', () => {
  it('toggles through click and reports state', async () => {
    const onCheckedChange = vi.fn()
    render(<Checkbox checked={false} onCheckedChange={onCheckedChange} label="Show places" />)
    const box = screen.getByRole('checkbox', { name: 'Show places' })
    expect(box).not.toBeChecked()
    await userEvent.click(box)
    expect(onCheckedChange).toHaveBeenCalledWith(true)
  })

  it('supports keyboard toggling', async () => {
    const onCheckedChange = vi.fn()
    render(<Checkbox checked onCheckedChange={onCheckedChange} label="Dated only" />)
    const box = screen.getByRole('checkbox', { name: 'Dated only' })
    box.focus()
    await userEvent.keyboard(' ')
    expect(onCheckedChange).toHaveBeenCalledWith(false)
  })
})
