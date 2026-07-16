import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  getEntityOptions,
  searchWorldOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import type { FieldDefinitionOut } from '../../api/generated/types.gen'
import { Input, Label } from '../../components/ui'
import type { FieldDraft, FieldValue } from './fieldValues'

export default function CustomFieldInputs({
  worldId,
  definitions,
  draft,
  onChange,
}: {
  worldId: string
  definitions: FieldDefinitionOut[]
  draft: FieldDraft
  onChange: (id: string, value: FieldValue) => void
}) {
  if (definitions.length === 0) return null
  return (
    <fieldset className="space-y-4">
      <legend className="mb-1 font-display text-sm font-semibold tracking-wide text-ink-muted uppercase">
        Fields
      </legend>
      {definitions.map((def) => (
        <FieldInput
          key={def.id}
          worldId={worldId}
          def={def}
          value={draft[def.id]}
          onChange={(v) => onChange(def.id, v)}
        />
      ))}
    </fieldset>
  )
}

function FieldInput({
  worldId,
  def,
  value,
  onChange,
}: {
  worldId: string
  def: FieldDefinitionOut
  value: FieldValue | undefined
  onChange: (value: FieldValue) => void
}) {
  const inputId = `field-${def.id}`
  const label = def.required ? `${def.label} *` : def.label
  const options = ((def.config as { options?: string[] }).options ?? [])

  switch (def.field_type) {
    case 'text':
      return (
        <div>
          <Label htmlFor={inputId}>{label}</Label>
          <Input
            id={inputId}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      )
    case 'markdown':
      return (
        <div>
          <Label htmlFor={inputId}>{label}</Label>
          <textarea
            id={inputId}
            rows={4}
            className="w-full rounded border border-hairline bg-ground px-3 py-2 font-mono text-sm text-ink"
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      )
    case 'number':
      return (
        <div>
          <Label htmlFor={inputId}>{label}</Label>
          <Input
            id={inputId}
            type="number"
            value={
              typeof value === 'number'
                ? String(value)
                : typeof value === 'string'
                  ? value
                  : ''
            }
            onChange={(e) => {
              const raw = e.target.value
              if (raw.trim() === '') {
                // Firefox reports badInput (letters in a number input) as
                // value '' — that's INVALID, not a clear: keep a non-numeric
                // sentinel so numberFieldsAreValid blocks the submit instead
                // of silently nulling the stored value.
                onChange(e.target.validity.badInput ? 'invalid' : '')
                return
              }
              const parsed = Number(raw)
              // A non-finite parse (e.g. "1e400" → Infinity) would JSON-serialize
              // to null — the clear-sentinel — so keep the raw string in the draft
              // (the user still sees their input) and let numberFieldsAreValid
              // block the submit with a visible error.
              onChange(Number.isFinite(parsed) ? parsed : raw)
            }}
          />
        </div>
      )
    case 'boolean':
      return (
        <label className="flex items-center gap-2 text-sm font-medium text-ink-muted">
          <input
            type="checkbox"
            className="accent-primary"
            aria-label={label}
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
          {label}
        </label>
      )
    case 'date':
      return (
        <div>
          <Label htmlFor={inputId}>{label}</Label>
          <Input
            id={inputId}
            type="date"
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      )
    case 'single_select':
      return (
        <div>
          <Label htmlFor={inputId}>{label}</Label>
          <select
            id={inputId}
            className="w-full rounded border border-hairline bg-ground px-3 py-2 text-sm text-ink"
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">—</option>
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
      )
    case 'multi_select': {
      const picked = Array.isArray(value) ? value : []
      return (
        <fieldset>
          <legend className="mb-1 block font-display text-sm font-medium text-ink-muted">
            {label}
          </legend>
          <div className="flex flex-wrap gap-3">
            {options.map((o) => (
              <label key={o} className="flex items-center gap-1 text-sm text-ink-muted">
                <input
                  type="checkbox"
                  className="accent-primary"
                  aria-label={o}
                  checked={picked.includes(o)}
                  onChange={(e) =>
                    onChange(
                      e.target.checked
                        ? [...picked, o]
                        : picked.filter((p) => p !== o),
                    )
                  }
                />
                {o}
              </label>
            ))}
          </div>
        </fieldset>
      )
    }
    case 'reference':
      return (
        <div>
          <Label htmlFor={inputId}>{label}</Label>
          <ReferencePicker
            inputId={inputId}
            worldId={worldId}
            value={typeof value === 'string' ? value : null}
            onChange={onChange}
          />
        </div>
      )
    default:
      return null
  }
}

function ReferencePicker({
  inputId,
  worldId,
  value,
  onChange,
}: {
  inputId: string
  worldId: string
  value: string | null
  onChange: (value: FieldValue) => void
}) {
  const [search, setSearch] = useState('')
  const picked = useQuery({
    ...getEntityOptions({ path: { world_id: worldId, entity_id: value ?? '' } }),
    enabled: value !== null && value !== '',
  })
  const results = useQuery({
    ...searchWorldOptions({ path: { world_id: worldId }, query: { q: search } }),
    enabled: search.trim().length >= 2,
  })

  if (value) {
    return (
      <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-sm text-primary">
        {picked.data?.name ?? '…'}
        <button
          type="button"
          aria-label="clear reference"
          className="text-primary/60 hover:text-primary"
          onClick={() => onChange('')}
        >
          ×
        </button>
      </span>
    )
  }
  return (
    <div className="space-y-1">
      <Input
        id={inputId}
        placeholder="find an entity…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {(results.data ?? []).length > 0 && (
        <div className="flex flex-wrap gap-1">
          {(results.data ?? []).map((r) => (
            <button
              key={r.id}
              type="button"
              className="rounded-full border border-hairline px-2 py-0.5 text-xs hover:bg-ink/10"
              onClick={() => {
                onChange(r.id)
                setSearch('')
              }}
            >
              {r.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
