import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ColorSwatchPicker } from './ColorSwatchPicker'
import { TYPE_COLOR_PALETTE, nextDefaultColor } from './palette'

describe('ColorSwatchPicker', () => {
  it('clicking a swatch reports its hex', async () => {
    const onChange = vi.fn()
    render(<ColorSwatchPicker value={TYPE_COLOR_PALETTE[0]} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: `Use color ${TYPE_COLOR_PALETTE[2]}` }))
    expect(onChange).toHaveBeenCalledWith(TYPE_COLOR_PALETTE[2])
  })

  it('typing a custom hex reports it', async () => {
    const onChange = vi.fn()
    render(<ColorSwatchPicker value="#3e5ba9" onChange={onChange} />)
    const hex = screen.getByLabelText('Custom hex color')
    await userEvent.clear(hex)
    expect(onChange).toHaveBeenCalled()
  })
})

describe('nextDefaultColor', () => {
  it('picks the first unused palette hue', () => {
    expect(nextDefaultColor([TYPE_COLOR_PALETTE[0]])).toBe(TYPE_COLOR_PALETTE[1])
  })
  it('cycles when all are used', () => {
    expect(nextDefaultColor([...TYPE_COLOR_PALETTE])).toBe(TYPE_COLOR_PALETTE[0])
  })
})
