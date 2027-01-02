import { afterEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import type { FieldDefinitionOut } from '../../api/generated/types.gen'
import { jsonResponse, renderWithProviders } from '../../test/helpers'
import CustomFieldsDisplay from './CustomFieldsDisplay'

const DEF = (
  id: string, label: string, field_type: FieldDefinitionOut['field_type'],
  extra: Partial<FieldDefinitionOut> = {},
): FieldDefinitionOut => ({
  id, entity_type_id: 't-person', key: id, label, field_type,
  config: {}, required: false, sort_order: 0,
  created_at: '2026-07-11T12:00:00Z', updated_at: '2026-07-11T12:00:00Z',
  ...extra,
})

afterEach(() => vi.unstubAllGlobals())

describe('CustomFieldsDisplay', () => {
  it('renders nothing when no definitions have a value', () => {
    const { container } = renderWithProviders(
      <CustomFieldsDisplay
        worldId="w1"
        entityId="e-frodo"
        definitions={[DEF('f-title', 'Title', 'text')]}
        values={{}}
      />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('renders the panel as a real Card (bg-surface), not the hand-rolled border-only div', () => {
    const { container } = renderWithProviders(
      <CustomFieldsDisplay
        worldId="w1"
        entityId="e-frodo"
        definitions={[DEF('f-title', 'Title', 'text')]}
        values={{ 'f-title': 'Baggins' }}
      />,
    )
    expect(container.querySelector('.bg-surface')).not.toBeNull()
    expect(screen.getByText('Baggins')).toBeInTheDocument()
  })

  it('renders boolean and multi_select values as before', () => {
    renderWithProviders(
      <CustomFieldsDisplay
        worldId="w1"
        entityId="e-frodo"
        definitions={[
          DEF('f-alive', 'Alive', 'boolean'),
          DEF('f-epi', 'Epithets', 'multi_select'),
        ]}
        values={{ 'f-alive': true, 'f-epi': ['brave', 'kind'] }}
      />,
    )
    expect(screen.getByText('Yes')).toBeInTheDocument()
    expect(screen.getByText('brave, kind')).toBeInTheDocument()
  })

  it('renders reference values as a link to the referenced entity', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({
          id: 'e-shire', name: 'The Shire', slug: 'the-shire', entity_type_id: 't-place',
        }),
      ),
    )
    renderWithProviders(
      <CustomFieldsDisplay
        worldId="w1"
        entityId="e-frodo"
        definitions={[DEF('f-home', 'Hometown', 'reference')]}
        values={{ 'f-home': 'e-shire' }}
      />,
    )
    const link = await screen.findByRole('link', { name: 'The Shire' })
    expect(link).toHaveAttribute('href', '/worlds/w1/entities/e-shire')
  })

  it('renders markdown values through WikiLinkMarkdown, resolving wikilinks against the entity', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input)
        if (url.includes('/links'))
          return jsonResponse({
            resolved: [
              {
                name: 'The Shire',
                entity: { id: 'e-shire', name: 'The Shire', slug: 'the-shire', entity_type_id: 't-place' },
              },
            ],
            unresolved: [],
          })
        return jsonResponse({})
      }),
    )
    renderWithProviders(
      <CustomFieldsDisplay
        worldId="w1"
        entityId="e-frodo"
        definitions={[DEF('f-hymn', 'Hymn', 'markdown')]}
        values={{ 'f-hymn': 'Sung of **[[The Shire]]**.' }}
      />,
    )
    const link = await screen.findByRole('link', { name: 'The Shire' })
    expect(link).toHaveAttribute('href', '/worlds/w1/entities/e-shire')
    // Bold markdown actually renders, unlike the old raw String(value).
    expect(screen.getByText('The Shire').closest('strong')).not.toBeNull()
    // Tailwind's reset leaves lists and headings without a look of their own.
    expect(link.closest('.prose-loom')).not.toBeNull()
  })

  it('leaves non-markdown text values as plain String(value)', () => {
    renderWithProviders(
      <CustomFieldsDisplay
        worldId="w1"
        entityId="e-frodo"
        definitions={[DEF('f-age', 'Age', 'number')]}
        values={{ 'f-age': 111 }}
      />,
    )
    expect(screen.getByText('111')).toBeInTheDocument()
  })
})
