import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, Route, Routes, useNavigate } from 'react-router'
import { renderWithProviders } from '../../test/helpers'
import LeaveWarning from './LeaveWarning'

function Editor() {
  const [unsaved, setUnsaved] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const navigate = useNavigate()
  return (
    <>
      <h1>Editor</h1>
      <p>{leaving ? 'Leaving' : 'Staying'}</p>
      <button onClick={() => setUnsaved(true)}>Type</button>
      <button onClick={() => setUnsaved(false)}>Finish saving</button>
      <Link to="/world">World</Link>
      <Link to="?version=2#top">Same page</Link>
      <button onClick={() => navigate('/moved', { state: { saved: true } })}>Move</button>
      <LeaveWarning when={unsaved} onLeaving={setLeaving} />
    </>
  )
}

const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const follow = (name: string) => userEvent.click(screen.getByRole('link', { name }))
const dialog = () => screen.findByRole('alertdialog', { name: 'Leave without saving?' })
const noDialog = () => expect(screen.queryByRole('alertdialog')).toBeNull()

/** The editor, opened from the world's page. */
async function openEditor() {
  const { router } = renderWithProviders(
    <Routes>
      <Route path="/world" element={<Link to="/editor">Edit</Link>} />
      <Route path="/editor" element={<Editor />} />
      <Route path="/moved" element={<Editor />} />
    </Routes>,
    { route: '/world' },
  )
  await follow('Edit')
  return router
}

describe('LeaveWarning', () => {
  it('asks before a link leaves unsaved text behind', async () => {
    const router = await openEditor()
    await press('Type')
    await follow('World')
    expect(await dialog()).toHaveAccessibleDescription(
      'What you wrote since the last save will be lost.',
    )
    await press('Cancel')
    await waitFor(noDialog)
    expect(router.state.location.pathname).toBe('/editor')

    await follow('World')
    await dialog()
    await press('Leave')
    expect(await screen.findByRole('link', { name: 'Edit' })).toBeInTheDocument()
    noDialog()
  })

  it('asks before going back', async () => {
    const router = await openEditor()
    await press('Type')
    await act(() => router.navigate(-1))
    await dialog()
    await press('Cancel')
    await waitFor(noDialog)
    expect(screen.getByRole('heading', { name: 'Editor' })).toBeInTheDocument()

    void act(() => void router.navigate(-1))
    await dialog()
    await press('Leave')
    expect(await screen.findByRole('link', { name: 'Edit' })).toBeInTheDocument()
  })

  it('does not ask when everything is saved, or on the same page', async () => {
    const router = await openEditor()
    await press('Type')
    await follow('Same page')
    noDialog()
    expect(router.state.location.search).toBe('?version=2')
    await press('Finish saving')
    await follow('World')
    expect(await screen.findByRole('link', { name: 'Edit' })).toBeInTheDocument()
  })

  it('lets the page itself move on after a save, but nobody else to that place later', async () => {
    const router = await openEditor()
    await press('Type')
    await press('Move')
    noDialog()
    expect(router.state.location.pathname).toBe('/moved')

    // The history keeps the state of the move, so back leads to "saved" text.
    await press('Finish saving')
    await follow('World')
    await follow('Edit')
    await press('Type')
    await act(() => router.navigate(-2))
    await dialog()
  })

  it('tells the page that someone is about to leave, until they stay', async () => {
    await openEditor()
    await press('Type')
    expect(screen.getByText('Staying')).toBeInTheDocument()
    await follow('World')
    await dialog()
    expect(screen.getByText('Leaving')).toBeInTheDocument()
    await press('Cancel')
    expect(await screen.findByText('Staying')).toBeInTheDocument()
  })

  it('goes on by itself once the save is through', async () => {
    await openEditor()
    await press('Type')
    await follow('World')
    await dialog()
    // The dialog hides the page behind it, also from getByRole.
    await userEvent.click(screen.getByText('Finish saving'), { pointerEventsCheck: 0 })
    expect(await screen.findByRole('link', { name: 'Edit' })).toBeInTheDocument()
  })

  it('holds back closing the tab only while something is unsaved', async () => {
    const heldBack = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    await openEditor()
    expect(heldBack()).toBe(false)
    await press('Type')
    expect(heldBack()).toBe(true)
    await press('Finish saving')
    expect(heldBack()).toBe(false)
    await press('Type')
    await follow('World')
    await dialog()
    await press('Leave')
    await screen.findByRole('link', { name: 'Edit' })
    expect(heldBack()).toBe(false)
  })
})
