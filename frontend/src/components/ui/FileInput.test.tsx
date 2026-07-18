import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FileInput } from './FileInput'

describe('FileInput', () => {
  it('fires onFiles with the chosen files', async () => {
    const onFiles = vi.fn()
    render(<FileInput label="Upload image" onFiles={onFiles} />)
    const file = new File(['x'], 'map.png', { type: 'image/png' })
    await userEvent.upload(screen.getByLabelText('Upload image'), file)
    expect(onFiles).toHaveBeenCalledWith([file])
  })
})
