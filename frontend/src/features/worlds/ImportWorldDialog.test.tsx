import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import WorldListPage from './WorldListPage'

const FILE = new File(['zip'], 'eldoria.zip', { type: 'application/zip' })

/** `answer` is what the import request gets. */
function renderPage(answer: Response | Promise<Response>) {
  const sent: Request[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      if (input instanceof Request && input.method === 'POST') {
        sent.push(input)
        return answer
      }
      return jsonResponse([])
    }),
  )
  renderWithProviders(
    <Routes>
      <Route path="/" element={<WorldListPage />} />
      <Route path="/worlds/:worldId" element={<p>inside the world</p>} />
    </Routes>,
  )
  return sent
}

const openDialog = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Import world' }))
  return screen.findByRole('dialog', { name: 'Import world' })
}

afterEach(() => vi.unstubAllGlobals())

describe('ImportWorldDialog', () => {
  it('imports the chosen file and opens the new world', async () => {
    const sent = renderPage(jsonResponse({ id: 'w9', name: 'Eldoria' }, 201))
    await openDialog()
    await userEvent.upload(screen.getByLabelText('Choose file'), FILE)

    expect(await screen.findByText('inside the world')).toBeInTheDocument()
    expect(await screen.findByText('Eldoria was imported')).toBeInTheDocument()
    expect(sent.map((request) => new URL(request.url).pathname)).toEqual(['/api/worlds/import'])
  })

  it('says why a file was refused, and lets go of it once closed', async () => {
    renderPage(jsonResponse({ detail: "This isn't a world exported from Loreweave" }, 422))
    await openDialog()
    await userEvent.upload(screen.getByLabelText('Choose file'), FILE)
    expect(
      await screen.findByText("This isn't a world exported from Loreweave"),
    ).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await openDialog()
    expect(
      screen.queryByText("This isn't a world exported from Loreweave"),
    ).not.toBeInTheDocument()
  })

  it("explains itself when a proxy, not Loreweave, says the file is too big", async () => {
    renderPage(new Response('<html>413</html>', { status: 413 }))
    await openDialog()
    await userEvent.upload(screen.getByLabelText('Choose file'), FILE)
    expect(await screen.findByText('Could not import the world')).toBeInTheDocument()
  })

  it('stays open while importing', async () => {
    renderPage(new Promise(() => {}))
    const dialog = await openDialog()
    await userEvent.upload(screen.getByLabelText('Choose file'), FILE)

    expect(await screen.findByRole('status')).toHaveTextContent(/few minutes/)
    expect(screen.getByLabelText('Importing…')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await userEvent.keyboard('{Escape}')
    expect(dialog).toBeInTheDocument()
  })
})
