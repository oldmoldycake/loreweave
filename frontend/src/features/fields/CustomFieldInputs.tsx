import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { IconX } from '@tabler/icons-react'
import {
  getEntityOptions,
  searchWorldOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import type { FieldDefinitionOut } from '../../api/generated/types.gen'
import { Checkbox, Chip, Input, Label, Select, Textarea } from '../../components/ui'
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
  // Required is enforced only when the entity is first created — the "*"
  // still applies here, but explain the create-only rule on hover so it
  // doesn't read as a hard constraint while editing.
  const requiredTitle = def.required
    ? 'Required at creation; not enforced when editing this entity later.'
    : undefined
  const options = ((def.config as { options?: string[] }).options ?? [])

  switch (def.field_type) {
    case 'text':
      return (
        <div>
          <Label htmlFor={inputId} title={requiredTitle}>{label}</Label>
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
          <Label htmlFor={inputId} title={requiredTitle}>{label}</Label>
          <Textarea
            id={inputId}
            rows={4}
            className="font-mono"
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      )
    case 'number':
      return (
        <div>
          <Label htmlFor={inputId} title={requiredTitle}>{label}</Label>
          <Input
            id={inputId}
            type="number"
            error={typeof value === 'string' && value.trim() !== ''}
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
        <Checkbox
          label={label}
          title={requiredTitle}
          checked={value === true}
          onCheckedChange={(c) => onChange(c)}
        />
      )
    case 'date':
      return (
        <div>
          <Label htmlFor={inputId} title={requiredTitle}>{label}</Label>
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
          <Label htmlFor={inputId} title={requiredTitle}>{label}</Label>
          <Select
            id={inputId}
            items={[{ value: '', label: '—' }, ...options.map((o) => ({ value: o, label: o }))]}
            value={typeof value === 'string' ? value : ''}
            onValueChange={onChange}
          />
        </div>
      )
    case 'multi_select': {
      const picked = Array.isArray(value) ? value : []
      return (
        <fieldset>
          <legend
            title={requiredTitle}
            className="mb-1 block font-display text-sm font-medium text-ink-muted"
          >
            {label}
          </legend>
          <div className="flex flex-wrap gap-3">
            {options.map((o) => (
              <Checkbox
                key={o}
                label={o}
                checked={picked.includes(o)}
                onCheckedChange={(c) =>
                  onChange(c ? [...picked, o] : picked.filter((p) => p !== o))
                }
              />
            ))}
          </div>
        </fieldset>
      )
    }
    case 'reference':
      return (
        <div>
          <Label htmlFor={inputId} title={requiredTitle}>{label}</Label>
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
          className="rounded text-primary/60 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
          onClick={() => onChange('')}
        >
          <IconX size={12} aria-hidden />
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
            <Chip
              key={r.id}
              onClick={() => {
                onChange(r.id)
                setSearch('')
              }}
            >
              {r.name}
            </Chip>
          ))}
        </div>
      )}
    </div>
  )
}
