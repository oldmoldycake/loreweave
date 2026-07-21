import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { renderWithProviders } from '../../test/helpers'
import MarkdownEditor from './MarkdownEditor'

describe('MarkdownEditor (smoke)', () => {
  it('mounts CodeMirror with the initial document', async () => {
    renderWithProviders(
      <MarkdownEditor value="Hello [[world]]" onChange={vi.fn()} search={vi.fn()} />,
    )
    const editor = await screen.findByLabelText('markdown editor')
    expect(editor).toBeInTheDocument()
    expect(editor.textContent).toContain('Hello [[world]]')
  })

  it('gives the container a focus-within ring like Input/Textarea', async () => {
    const { container } = renderWithProviders(
      <MarkdownEditor value="" onChange={vi.fn()} search={vi.fn()} />,
    )
    await screen.findByLabelText('markdown editor')
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('focus-within:border-primary')
    expect(root.className).toContain('focus-within:ring-1')
    expect(root.className).toContain('focus-within:ring-primary')
  })
})
