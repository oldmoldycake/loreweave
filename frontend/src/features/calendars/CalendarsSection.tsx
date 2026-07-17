import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  activateCalendarMutation,
  createCalendarMutation,
  deleteCalendarMutation,
  getTimelineQueryKey,
  listCalendarsQueryKey,
  listEntitiesQueryKey,
  listRelationshipsQueryKey,
  updateCalendarMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { CalendarOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText, SectionRule } from '../../components/ui'
import CalendarEditor from './CalendarEditor'
import { useCalendars } from './useCalendars'
import {
  type CalendarDraft,
  draftFromCalendar,
  draftToPayload,
  emptyDraft,
} from './calendarDraft'

/** World settings block: the active calendar, anchored extras, and the
 * owner-only builder. Breaking-edit / activation 409 counts surface
 * verbatim — they ARE the actionable copy ("N stored dates…"). */
export default function CalendarsSection({
  worldId,
  isOwner,
}: {
  worldId: string
  isOwner: boolean
}) {
  const calendars = useCalendars(worldId)
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<'new' | string | null>(null)
  const [draft, setDraft] = useState<CalendarDraft>(emptyDraft())
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listCalendarsQueryKey({ path: { world_id: worldId } }),
    })
  const closeEditor = () => {
    setEditing(null)
    setFormError(null)
    invalidate()
  }
  const create = useMutation({ ...createCalendarMutation(), onSuccess: closeEditor })
  const update = useMutation({ ...updateCalendarMutation(), onSuccess: closeEditor })
  const remove = useMutation({ ...deleteCalendarMutation(), onSuccess: invalidate })
  const activate = useMutation({
    ...activateCalendarMutation(),
    onSuccess: (out) => {
      setNotice(`Calendar activated — ${out.converted_dates} dates converted.`)
      invalidate()
      // activate_with_conversion rewrites every stored entity/relationship
      // date server-side, so mounted consumers of those need a refetch too.
      queryClient.invalidateQueries({
        queryKey: listEntitiesQueryKey({ path: { world_id: worldId } }),
      })
      queryClient.invalidateQueries({
        queryKey: listRelationshipsQueryKey({ path: { world_id: worldId } }),
      })
      queryClient.invalidateQueries({
        queryKey: getTimelineQueryKey({ path: { world_id: worldId } }),
      })
    },
  })

  const submit = () => {
    const result = draftToPayload(draft)
    if ('error' in result) {
      setFormError(result.error)
      return
    }
    setFormError(null)
    if (editing === 'new')
      create.mutate({ path: { world_id: worldId }, body: result.payload })
    else if (editing)
      update.mutate({
        path: { world_id: worldId, calendar_id: editing }, body: result.payload,
      })
  }

  const openEditor = (cal: CalendarOut | null) => {
    setNotice(null)
    setFormError(null)
    setEditing(cal ? cal.id : 'new')
    setDraft(cal ? draftFromCalendar(cal) : emptyDraft())
  }

  const mutationError =
    [create, update, remove, activate].find((m) => m.isError)?.error ?? null
  const pending = create.isPending || update.isPending

  return (
    <section className="space-y-3" aria-label="calendars">
      <SectionRule>Calendars</SectionRule>
      {calendars.isError && (
        <ErrorText>{errorDetail(calendars.error, 'Could not load calendars')}</ErrorText>
      )}
      <Card>
        <ul className="space-y-2">
          {(calendars.data ?? []).map((cal) => (
            <li key={cal.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-ink">{cal.name}</span>
              {cal.is_active ? (
                <span className="font-display text-xs text-primary">active</span>
              ) : (
                <span className="text-xs text-ink-faint">
                  anchored at day {cal.anchor_day_offset}
                </span>
              )}
              <span className="text-xs text-ink-faint">
                {cal.eras.length} eras · {cal.months.length} months
                {cal.leap_rules.length > 0 && ` · ${cal.leap_rules.length} leap rules`}
              </span>
              {isOwner && (
                <span className="ml-auto flex gap-2">
                  <button type="button" aria-label={`edit ${cal.name}`}
                    className="text-primary hover:underline"
                    onClick={() => openEditor(cal)}>
                    Edit
                  </button>
                  {!cal.is_active && (
                    <>
                      <button type="button" aria-label={`activate ${cal.name}`}
                        className="text-primary hover:underline"
                        disabled={activate.isPending}
                        onClick={() => {
                          if (window.confirm(
                            `Activate "${cal.name}"? Every stored date will be ` +
                            'converted through the shared day-axis.',
                          ))
                            activate.mutate({
                              path: { world_id: worldId, calendar_id: cal.id },
                            })
                        }}>
                        Activate
                      </button>
                      <button type="button" aria-label={`delete ${cal.name}`}
                        className="text-ink-muted hover:text-danger"
                        disabled={remove.isPending}
                        onClick={() => {
                          if (window.confirm(`Delete calendar "${cal.name}"?`))
                            remove.mutate({
                              path: { world_id: worldId, calendar_id: cal.id },
                            })
                        }}>
                        Delete
                      </button>
                    </>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
        {notice && <p className="mt-2 text-xs text-ink-muted">{notice}</p>}
        <ErrorText>
          {mutationError ? errorDetail(mutationError, 'Calendar change failed') : null}
        </ErrorText>
        {isOwner && editing === null && (
          <div className="mt-3">
            <Button type="button" onClick={() => openEditor(null)}>New calendar</Button>
          </div>
        )}
        {isOwner && editing !== null && (
          <CalendarEditor
            draft={draft}
            onChange={setDraft}
            onSubmit={submit}
            submitLabel="Save calendar"
            error={formError}
            pending={pending}
          />
        )}
      </Card>
      <p className="text-xs text-ink-faint">
        Dates are stored in the active calendar. Extra calendars appear as
        read-only conversions until you activate one, which converts every
        stored date in one step (blocked with a count if any date will not fit).
      </p>
    </section>
  )
}
