import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider, useToast } from './Toast'

function Trigger() {
  const toast = useToast()
  return (
    <div>
      <button onClick={() => toast.success('Entity saved')}>save</button>
      <button onClick={() => toast.error('Could not save')}>fail</button>
    </div>
  )
}

describe('Toast', () => {
  it('success() surfaces the message', async () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'save' }))
    expect(await screen.findByText('Entity saved')).toBeInTheDocument()
  })

  it('error() surfaces with the danger edge', async () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'fail' }))
    const text = await screen.findByText('Could not save')
    expect(text.closest('[data-toast-variant]')).toHaveAttribute('data-toast-variant', 'error')
  })
})
