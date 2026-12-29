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

  it('reveals the hex input behind a Custom… affordance, then reports typing', async () => {
    const onChange = vi.fn()
    render(<ColorSwatchPicker value="#3e5ba9" onChange={onChange} />)
    // A palette value keeps the raw hex field hidden until asked for.
    expect(screen.queryByLabelText('Custom hex color')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /custom/i }))
    const hex = screen.getByLabelText('Custom hex color')
    await userEvent.clear(hex)
    expect(onChange).toHaveBeenCalled()
  })

  it('marks nothing and shows no hex code while no colour is set', () => {
    render(<ColorSwatchPicker value="" onChange={vi.fn()} />)
    expect(screen.queryByRole('button', { pressed: true })).toBeNull()
    expect(screen.queryByLabelText('Custom hex color')).toBeNull()
  })

  it('shows the hex input up front for a non-palette value', () => {
    render(<ColorSwatchPicker value="#123456" onChange={vi.fn()} />)
    expect(screen.getByLabelText('Custom hex color')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /custom/i })).toBeNull()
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
