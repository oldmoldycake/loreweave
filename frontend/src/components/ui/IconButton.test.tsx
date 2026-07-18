import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IconTrash } from '@tabler/icons-react'
import { IconButton } from './IconButton'

describe('IconButton', () => {
  it('exposes the label as accessible name and fires clicks', async () => {
    const onClick = vi.fn()
    render(<IconButton label="Delete map.png" icon={IconTrash} variant="danger" onClick={onClick} />)
    const btn = screen.getByRole('button', { name: 'Delete map.png' })
    await userEvent.click(btn)
    expect(onClick).toHaveBeenCalledOnce()
    expect(btn.querySelector('svg')).toBeInTheDocument()
  })

  it('ghost-danger variant carries exactly one hover text tone', () => {
    render(<IconButton label="remove x" icon={IconTrash} variant="ghost-danger" />)
    const btn = screen.getByRole('button', { name: 'remove x' })
    expect(btn.className.match(/hover:text-/g)).toHaveLength(1)
  })
})
