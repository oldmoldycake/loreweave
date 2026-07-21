import { useId } from 'react'
import { Input, Label, Textarea } from '../../components/ui'
import type { CalendarDef } from '../calendars/engine'
import DateRangeFields from '../dates/DateRangeFields'
import type { DateRangeDraft } from '../dates/dates'

export type RelationshipDates = DateRangeDraft

/**
 * Shared date-range/note/weight/tags inputs used by both the add and edit
 * relationship forms. Fully controlled: callers own the state and pass
 * values + onChange callbacks.
 */
export default function RelationshipDetailFields({
  dates,
  onDatesChange,
  note,
  onNoteChange,
  notePlaceholder,
  weight,
  onWeightChange,
  tags,
  onTagsChange,
  calendar,
}: {
  dates: RelationshipDates
  onDatesChange: (dates: RelationshipDates) => void
  note: string
  onNoteChange: (note: string) => void
  notePlaceholder?: string
  weight: string
  onWeightChange: (weight: string) => void
  tags: string
  onTagsChange: (tags: string) => void
  calendar: CalendarDef | null
}) {
  const weightId = useId()
  const tagsId = useId()
  return (
    <>
      <DateRangeFields dates={dates} onChange={onDatesChange} calendar={calendar} />
      <Textarea
        aria-label="note"
        rows={2}
        placeholder={notePlaceholder}
        value={note}
        onChange={(e) => onNoteChange(e.target.value)}
      />
      {/* aria-label (not the visible Label) is the accessible name — tests query the lowercase names; drop only with a coordinated test update. */}
      <div className="flex gap-2">
        <div className="w-20">
          <Label htmlFor={weightId}>Weight</Label>
          <Input
            id={weightId}
            aria-label="weight"
            inputMode="numeric"
            placeholder="weight"
            value={weight}
            onChange={(e) => onWeightChange(e.target.value)}
          />
        </div>
        <div className="flex-1">
          <Label htmlFor={tagsId}>Tags</Label>
          <Input
            id={tagsId}
            aria-label="tags"
            placeholder="tags, comma separated"
            value={tags}
            onChange={(e) => onTagsChange(e.target.value)}
          />
        </div>
      </div>
      <p className="text-xs text-ink-faint">
        Tie strength — heavier ties pull nodes closer in the graph.
      </p>
    </>
  )
}
