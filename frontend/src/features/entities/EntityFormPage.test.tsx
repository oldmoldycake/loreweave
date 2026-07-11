import { describe, expect, it, vi, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import EntityFormPage from './EntityFormPage'

afterEach(() => vi.unstubAllGlobals())

describe('EntityFormPage', () => {
  it('surfaces an error when the entity types fail to load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'boom' }, 500)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/worlds/:worldId/entities/new" element={<EntityFormPage mode="create" />} />
      </Routes>,
      { route: '/worlds/w1/entities/new' },
    )
    expect(await screen.findByText(/could not load entity types/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save/i })).toBeDisabled()
  })
})
