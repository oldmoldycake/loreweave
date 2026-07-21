import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Input } from './Input'

describe('Input', () => {
  it('defaults to the full-width md size', () => {
    render(<Input aria-label="name" />)
    expect(screen.getByRole('textbox')).toHaveClass('w-full', 'px-3', 'py-2', 'text-sm')
  })

  it('size="sm" applies compact padding without forcing full width', () => {
    render(<Input aria-label="name" size="sm" />)
    const input = screen.getByRole('textbox')
    expect(input).toHaveClass('px-2', 'py-1', 'text-sm')
    expect(input).not.toHaveClass('w-full')
  })

  it('keeps focus-ring and error styling at the sm size', () => {
    render(<Input aria-label="name" size="sm" error />)
    const input = screen.getByRole('textbox')
    expect(input).toHaveClass('focus:ring-1', 'focus:outline-none')
    expect(input).toHaveClass('border-danger', 'focus:border-danger', 'focus:ring-danger')
    expect(input).toHaveAttribute('aria-invalid', 'true')
  })

  it('forwards disabled at the sm size', () => {
    render(<Input aria-label="name" size="sm" disabled />)
    expect(screen.getByRole('textbox')).toBeDisabled()
  })
})
