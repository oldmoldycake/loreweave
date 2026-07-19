import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { Route, Routes } from 'react-router'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import PublicLayout from './PublicLayout'

const WORLD = {
  name: 'Emberfall',
  slug: 'emberfall',
  description: 'A world of fire and ash.',
  entity_count: 3,
  types: [],
  tags: [],
  calendar: null,
}

afterEach(() => vi.unstubAllGlobals())

function renderLayout(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/p/:worldSlug" element={<PublicLayout />}>
        <Route index element={<div>entities stub</div>} />
      </Route>
    </Routes>,
    { route },
  )
}

describe('PublicLayout', () => {
  it('renders the world name, three tabs, and the footer, with no log-out control', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(WORLD)))
    renderLayout('/p/emberfall')

    expect(await screen.findByText('Emberfall')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Entities' })).toHaveAttribute(
      'href',
      '/p/emberfall',
    )
    expect(screen.getByRole('link', { name: 'Graph' })).toHaveAttribute(
      'href',
      '/p/emberfall/graph',
    )
    expect(screen.getByRole('link', { name: 'Timeline' })).toHaveAttribute(
      'href',
      '/p/emberfall/timeline',
    )
    expect(screen.getByText('Powered by Loreweave')).toBeInTheDocument()
    expect(screen.queryByText('Log out')).not.toBeInTheDocument()
  })

  it('sets the document title and meta description from the world', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(WORLD)))
    renderLayout('/p/emberfall')

    await screen.findByText('Emberfall')
    expect(document.title).toBe('Emberfall · Loreweave')
    expect(document.querySelector('meta[name="description"]')).toHaveAttribute(
      'content',
      'A world of fire and ash.',
    )
  })

  it('restores a pre-existing document title and meta description on unmount', async () => {
    document.title = 'Loreweave'
    document.querySelector('meta[name="description"]')?.remove()
    const priorMeta = document.createElement('meta')
    priorMeta.setAttribute('name', 'description')
    priorMeta.setAttribute('content', 'prior description')
    document.head.appendChild(priorMeta)

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(WORLD)))
    const view = renderLayout('/p/emberfall')
    await screen.findByText('Emberfall')
    expect(document.title).toBe('Emberfall · Loreweave')

    view.unmount()

    expect(document.title).toBe('Loreweave')
    expect(document.querySelector('meta[name="description"]')).toHaveAttribute(
      'content',
      'prior description',
    )
    priorMeta.remove()
  })

  it('removes a meta description it created itself on unmount (none existed before)', async () => {
    document.title = 'Loreweave'
    document.querySelector('meta[name="description"]')?.remove()

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(WORLD)))
    const view = renderLayout('/p/emberfall')
    await screen.findByText('Emberfall')
    expect(document.querySelector('meta[name="description"]')).not.toBeNull()

    view.unmount()

    expect(document.querySelector('meta[name="description"]')).toBeNull()
    expect(document.title).toBe('Loreweave')
  })

  it('renders NotFoundPage when the world does not exist or is not published', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ detail: 'Not found' }, 404)),
    )
    renderLayout('/p/nope')

    expect(
      await screen.findByRole('heading', {
        name: "This page doesn't exist — or you don't have access.",
      }),
    ).toBeInTheDocument()
  })
})
