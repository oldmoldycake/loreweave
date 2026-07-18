import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SegmentedControl } from './SegmentedControl'

const OPTIONS = [
  { value: 'era', label: 'Era' },
  { value: 'century', label: 'Century' },
  { value: 'year', label: 'Year' },
]

describe('SegmentedControl', () => {
  it('reports a new selection', async () => {
    const onValueChange = vi.fn()
    render(
      <SegmentedControl options={OPTIONS} value="era" onValueChange={onValueChange} aria-label="Zoom" />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Century' }))
    expect(onValueChange).toHaveBeenCalledWith('century')
  })

  it('clicking the active segment cannot empty the selection', async () => {
    const onValueChange = vi.fn()
    render(
      <SegmentedControl options={OPTIONS} value="era" onValueChange={onValueChange} aria-label="Zoom" />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Era', pressed: true }))
    expect(onValueChange).not.toHaveBeenCalled()
  })
})
