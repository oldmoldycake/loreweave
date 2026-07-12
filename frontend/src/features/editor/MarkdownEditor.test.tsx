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
})
