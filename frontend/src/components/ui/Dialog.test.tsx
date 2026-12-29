import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfirmDialog } from './Dialog'

function Harness({ onConfirm }: { onConfirm: () => void }) {
  return (
    <ConfirmDialog
      open
      onOpenChange={() => {}}
      title="Delete Mira Thistledown?"
      description="Her relationships and mentions will be removed."
      confirmLabel="Delete"
      danger
      onConfirm={onConfirm}
    />
  )
}

describe('ConfirmDialog', () => {
  it('renders title, description, and a specific confirm verb', () => {
    render(<Harness onConfirm={() => {}} />)
    expect(screen.getByRole('alertdialog', { name: 'Delete Mira Thistledown?' })).toBeInTheDocument()
    expect(screen.getByText('Her relationships and mentions will be removed.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  })

  it('confirm fires the callback; cancel closes without firing', async () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Remove Bob?"
        confirmLabel="Remove"
        onConfirm={onConfirm}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onConfirm).toHaveBeenCalledOnce()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything())
  })

  it('busy disables both buttons and Escape', async () => {
    const onOpenChange = vi.fn()
    const { rerender } = render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Delete type Character?"
        confirmLabel="Delete"
        onConfirm={() => {}}
        busy
      />,
    )
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await userEvent.keyboard('{Escape}')
    expect(onOpenChange).not.toHaveBeenCalled()

    rerender(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Delete type Character?"
        confirmLabel="Delete"
        onConfirm={() => {}}
      />,
    )
    await userEvent.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything())
  })
})
