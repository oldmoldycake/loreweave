import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { jsonResponse, renderWithProviders } from '../test/helpers'
import WorldTabBar from './WorldTabBar'

const WORLD_ID = 'b7f6e3a0-0000-4000-8000-000000000001'
const WORLD = {
  id: WORLD_ID,
  name: 'Emberfall',
  slug: 'emberfall',
  description: '',
  owner_id: 'b7f6e3a0-0000-4000-8000-000000000002',
  created_at: '2026-07-10T12:00:00Z',
  updated_at: '2026-07-10T12:00:00Z',
}

afterEach(() => vi.unstubAllGlobals())

function stubWorlds() {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input)
      return Promise.resolve(
        url.endsWith('/worlds') ? jsonResponse([WORLD]) : jsonResponse(WORLD),
      )
    }),
  )
}

describe('WorldTabBar', () => {
  it('renders nothing outside a world route', () => {
    stubWorlds()
    renderWithProviders(<WorldTabBar />, { route: '/' })
    expect(screen.queryByRole('navigation', { name: 'World sections' })).not.toBeInTheDocument()
  })

  it('renders the six section tabs with world-scoped hrefs', async () => {
    stubWorlds()
    renderWithProviders(<WorldTabBar />, { route: `/worlds/${WORLD_ID}/timeline` })
    expect(await screen.findByText('Emberfall')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Entities' })).toHaveAttribute(
      'href',
      `/worlds/${WORLD_ID}/entities`,
    )
    expect(screen.getByRole('link', { name: 'Maps' })).toHaveAttribute(
      'href',
      `/worlds/${WORLD_ID}/maps`,
    )
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      `/worlds/${WORLD_ID}/settings`,
    )
  })

  it('marks the current section as active', async () => {
    stubWorlds()
    renderWithProviders(<WorldTabBar />, { route: `/worlds/${WORLD_ID}/timeline` })
    expect(await screen.findByRole('link', { name: 'Timeline' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('link', { name: 'Graph' })).not.toHaveAttribute('aria-current')
  })

  it('makes the strip horizontally scrollable with snap points, for narrow viewports', async () => {
    stubWorlds()
    renderWithProviders(<WorldTabBar />, { route: `/worlds/${WORLD_ID}/timeline` })
    await screen.findByText('Emberfall')
    const strip = screen.getByRole('navigation', { name: 'World sections' })
      .firstElementChild as HTMLElement
    expect(strip.className).toContain('overflow-x-auto')
    expect(strip.className).toContain('snap-x')
  })

  it('only applies the masked edge fade once the strip actually overflows', async () => {
    stubWorlds()
    renderWithProviders(<WorldTabBar />, { route: `/worlds/${WORLD_ID}/timeline` })
    await screen.findByText('Emberfall')
    const strip = screen.getByRole('navigation', { name: 'World sections' })
      .firstElementChild as HTMLElement

    // jsdom reports 0/0 for scroll/client width by default: no overflow yet.
    expect(strip.className).not.toContain('mask-image')

    Object.defineProperty(strip, 'scrollWidth', { configurable: true, value: 800 })
    Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 400 })
    fireEvent(window, new Event('resize'))

    expect(strip.className).toContain('mask-image')
  })
})
