import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ThemeToggle, { applyThemePreference, readThemePreference } from './ThemeToggle'

beforeEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.theme
})

describe('ThemeToggle', () => {
  it('cycles system → light → dark → system, stamping <html> and persisting', async () => {
    render(<ThemeToggle />)
    const button = screen.getByRole('button', { name: 'System theme' })

    await userEvent.click(button)
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('loreweave-theme')).toBe('light')
    expect(screen.getByRole('button', { name: 'Light theme' })).toBeInTheDocument()

    await userEvent.click(button)
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('loreweave-theme')).toBe('dark')

    await userEvent.click(button)
    // system = BOTH the attribute and the stored key removed (the CSS media
    // query takes over when the attribute is absent).
    expect(document.documentElement.dataset.theme).toBeUndefined()
    expect(localStorage.getItem('loreweave-theme')).toBeNull()
    expect(screen.getByRole('button', { name: 'System theme' })).toBeInTheDocument()
  })

  it('initializes from a stored explicit preference and ignores garbage', () => {
    localStorage.setItem('loreweave-theme', 'dark')
    expect(readThemePreference()).toBe('dark')
    localStorage.setItem('loreweave-theme', 'sepia')
    expect(readThemePreference()).toBe('system')
  })

  it('applyThemePreference stamps and unstamps the root element', () => {
    applyThemePreference('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    applyThemePreference('system')
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })
})
