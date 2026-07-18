import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Skeleton, SkeletonCards, SkeletonRows } from './Skeleton'

describe('Skeleton', () => {
  it('is presentational only', () => {
    const { container } = render(<Skeleton className="h-4 w-24" />)
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
  })
})

describe('Skeleton composites', () => {
  it('SkeletonCards announces one loading status with the requested cards', () => {
    render(<SkeletonCards count={3} />)
    const status = screen.getByRole('status', { name: 'Loading' })
    expect(status.querySelectorAll('[data-skeleton-card]')).toHaveLength(3)
  })

  it('SkeletonRows announces one loading status', () => {
    render(<SkeletonRows count={2} />)
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
  })
})
