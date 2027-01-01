import { useEffect, useId, useRef } from 'react'
import { IconX } from '@tabler/icons-react'
import type {
  EntityOut,
  EntityTypeOut,
  FieldDefinitionOut,
  WorldOut,
} from '../../api/generated/types.gen'
import { Checkbox, Chip, IconButton, Input, Label, Select, Textarea } from '../../components/ui'
import type { CalendarDef } from '../calendars/engine'
import DateRangeFields from '../dates/DateRangeFields'
import CustomFieldInputs from '../fields/CustomFieldInputs'
import { addTags, type DraftProblem, type EntityDraft } from './draft'
import PublicAddress from './PublicAddress'

// The kit's fields, as high as a finger needs. A checkbox is, with its label.
const FIELDS =
  '[&_:is(input:not([aria-hidden]),[role=combobox])]:min-h-11 [&_label:has([role=checkbox])]:min-h-11'

/** All there is to an entity besides its text. Lies on the page and leaves the
 * rest of it usable. */
export default function DetailsPanel({
  id,
  typeFieldId,
  worldId,
  world,
  saved,
  saving,
  onUpdateAddress,
  draft,
  change,
  types,
  definitions,
  calendar,
  problem,
  tagText,
  onTagText,
  onClose,
}: {
  id: string
  typeFieldId: string
  worldId: string
  world: WorldOut | undefined
  /** None yet for a new entity. */
  saved: EntityOut | undefined
  saving: boolean
  onUpdateAddress: () => Promise<boolean>
  draft: EntityDraft
  change: (patch: Partial<EntityDraft>) => void
  types: EntityTypeOut[]
  definitions: FieldDefinitionOut[]
  calendar: CalendarDef | null
  /** What stopped a save. If it's in here, it gets the focus. */
  problem: DraftProblem | null
  /** A tag that is typed but not added yet. */
  tagText: string
  onTagText: (text: string) => void
  onClose: () => void
}) {
  const uid = useId()
  const panel = useRef<HTMLElement>(null)
  const tagField = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (problem) panel.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus()
  }, [problem])

  const addTyped = (text: string) => {
    if (text.trim()) change({ tags: addTags(draft.tags, text) })
  }

  return (
    <section
      ref={panel}
      id={id}
      aria-labelledby={`${uid}-title`}
      className={`pointer-events-auto mt-3 mr-[max(12px,2.2vw)] mb-4 min-h-0 w-[min(360px,calc(100%-24px))] space-y-5 self-end overflow-y-auto overscroll-contain rounded bg-surface px-[18px] pt-3.5 pb-5 shadow-xl max-[701px]:mt-auto max-[701px]:mr-0 max-[701px]:mb-0 max-[701px]:max-h-[78vh] max-[701px]:w-full max-[701px]:rounded-b-none ${FIELDS}`}
    >
      <div className="mb-2 flex items-center justify-between">
        <h2 id={`${uid}-title`} className="font-display text-lg font-semibold text-ink">
          Details
        </h2>
        <IconButton label="Close details" icon={IconX} className="-mr-2" onClick={onClose} />
      </div>
      <div>
        <Label htmlFor={typeFieldId}>Type</Label>
        <Select
          id={typeFieldId}
          items={types.map((type) => ({ value: type.id, label: type.name }))}
          value={draft.typeId || null}
          onValueChange={(typeId) => change({ typeId })}
          placeholder="Choose a type"
        />
      </div>
      <fieldset className="min-w-0">
        <legend className="mb-1 font-display text-sm font-medium text-ink-muted">
          In-world dates
        </legend>
        <DateRangeFields
          dates={draft.dates}
          onChange={(dates) => change({ dates })}
          calendar={calendar}
          hint="Leave blank for unknown. Dated entities appear on the timeline."
          notNumbers={problem?.where === 'dates' ? problem.message : undefined}
        />
      </fieldset>
      <CustomFieldInputs
        worldId={worldId}
        definitions={definitions}
        draft={draft.fields}
        onChange={(field, value) => change({ fields: { ...draft.fields, [field]: value } })}
        notNumbers={problem?.where === 'fields' ? problem.message : undefined}
      />
      <div>
        <Label htmlFor={`${uid}-tags`}>Tags</Label>
        {draft.tags.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {draft.tags.map((tag) => (
              <Chip
                key={tag}
                className="max-w-full wrap-anywhere"
                removeLabel={`remove ${tag}`}
                onRemove={() => {
                  change({ tags: draft.tags.filter((other) => other !== tag) })
                  // Its button is gone.
                  tagField.current?.focus()
                }}
              >
                #{tag}
              </Chip>
            ))}
          </div>
        )}
        <Input
          ref={tagField}
          id={`${uid}-tags`}
          placeholder="Add a tag, then press Enter"
          value={tagText}
          onChange={(e) => {
            const typed = e.target.value
            const end = typed.lastIndexOf(',') + 1
            addTyped(typed.slice(0, end))
            onTagText(end > 0 ? typed.slice(end).trimStart() : typed)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return
            addTyped(tagText)
            onTagText('')
          }}
          onBlur={() => {
            addTyped(tagText)
            onTagText('')
          }}
        />
      </div>
      <div>
        <Label htmlFor={`${uid}-notes`}>Dev notes (private, non-canon)</Label>
        <Textarea
          id={`${uid}-notes`}
          rows={5}
          tone="note"
          placeholder="Only editors of this world see these"
          value={draft.devNotes}
          onChange={(e) => change({ devNotes: e.target.value })}
        />
      </div>
      <div>
        <Checkbox
          label="Hidden from public"
          checked={draft.hidden}
          onCheckedChange={(hidden) => change({ hidden })}
        />
        <p className="-mt-1.5 text-xs text-ink-faint">
          If checked, visitors don't see it, even in a published world.
        </p>
      </div>
      {world?.published && saved && !saved.hidden_from_public && (
        <PublicAddress
          worldSlug={world.slug}
          entity={saved}
          saving={saving}
          onUpdate={onUpdateAddress}
        />
      )}
      <p className="text-xs text-ink-faint">
        In the story, type [[ to link another entity. [[Name|other words]] shows other words.
      </p>
    </section>
  )
}
