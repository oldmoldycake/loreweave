import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react'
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
import {
  Button,
  Card,
  ConfirmDialog,
  ErrorText,
  IconButton,
  SectionRule,
  useToast,
} from '../../components/ui'
import CalendarEditor from './CalendarEditor'
import { plural } from './plural'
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
  const toast = useToast()
  const [editing, setEditing] = useState<'new' | string | null>(null)
  const [draft, setDraft] = useState<CalendarDraft>(emptyDraft())
  const [formError, setFormError] = useState<string | null>(null)
  const [activating, setActivating] = useState<CalendarOut | null>(null)
  const [deleting, setDeleting] = useState<CalendarOut | null>(null)

  const calendarsKey = listCalendarsQueryKey({ path: { world_id: worldId } })
  const invalidate = () => queryClient.invalidateQueries({ queryKey: calendarsKey })
  // Activating a calendar rewrites every stored date server-side, and editing
  // the active one those whose month gets another number. So mounted consumers
  // of entities and relationships need a refetch too.
  const invalidateDates = () => {
    queryClient.invalidateQueries({
      queryKey: listEntitiesQueryKey({ path: { world_id: worldId } }),
    })
    queryClient.invalidateQueries({
      queryKey: listRelationshipsQueryKey({ path: { world_id: worldId } }),
    })
    queryClient.invalidateQueries({
      queryKey: getTimelineQueryKey({ path: { world_id: worldId } }),
    })
  }
  const closeEditor = (saved: CalendarOut) => {
    setEditing(null)
    setFormError(null)
    // The editor can be opened again before the new list is there. With the old
    // one, the next save would take out the eras and months that were just added.
    queryClient.setQueryData<CalendarOut[]>(calendarsKey, (list) =>
      list?.map((cal) => (cal.id === saved.id ? saved : cal)),
    )
    invalidate()
    if (saved.is_active) invalidateDates()
    toast.success('Calendar saved')
  }
  const create = useMutation({ ...createCalendarMutation(), onSuccess: closeEditor })
  const update = useMutation({ ...updateCalendarMutation(), onSuccess: closeEditor })
  const remove = useMutation({
    ...deleteCalendarMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Calendar deleted')
      setDeleting(null)
    },
  })
  const activate = useMutation({
    ...activateCalendarMutation(),
    onSuccess: (out) => {
      toast.success(`Calendar activated — ${plural(out.converted_dates, 'date')} converted.`)
      setActivating(null)
      invalidate()
      invalidateDates()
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
    setFormError(null)
    // What the server said was about the calendar that was open before.
    create.reset()
    update.reset()
    setEditing(cal ? cal.id : 'new')
    setDraft(cal ? draftFromCalendar(cal) : emptyDraft())
  }

  // Draft state is lifted here, so closing the builder doesn't drop it on
  // its own — reset explicitly so a later open never leaks a stale draft or a
  // lingering save-failed message from the cancelled attempt.
  const cancelEditor = () => {
    setEditing(null)
    setDraft(emptyDraft())
    setFormError(null)
    create.reset()
    update.reset()
  }

  const refusal = [create, update].find((m) => m.isError)?.error
  const error = formError ?? (refusal ? errorDetail(refusal, 'Calendar change failed') : null)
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
                  lines up with day {cal.anchor_day_offset} across calendars
                </span>
              )}
              <span className="text-xs text-ink-faint">
                {plural(cal.eras.length, 'era')} · {plural(cal.months.length, 'month')}
                {cal.leap_rules.length > 0 && ` · ${plural(cal.leap_rules.length, 'leap rule')}`}
              </span>
              {isOwner && (
                <span className="ml-auto flex items-center gap-2">
                  <IconButton
                    size="sm"
                    label={`edit ${cal.name}`}
                    icon={IconPencil}
                    onClick={() => openEditor(cal)}
                  />
                  {!cal.is_active && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`activate ${cal.name}`}
                        disabled={activate.isPending}
                        onClick={() => setActivating(cal)}
                      >
                        Activate
                      </Button>
                      <IconButton
                        size="sm"
                        label={`delete ${cal.name}`}
                        icon={IconTrash}
                        variant="ghost-danger"
                        disabled={remove.isPending}
                        onClick={() => setDeleting(cal)}
                      />
                    </>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
        {isOwner && editing === null && (
          <div className="mt-3">
            <Button type="button" icon={IconPlus} onClick={() => openEditor(null)}>
              New calendar
            </Button>
          </div>
        )}
        {isOwner && editing !== null && (
          <div className="pop-in">
            <CalendarEditor
              draft={draft}
              onChange={setDraft}
              onSubmit={submit}
              onCancel={cancelEditor}
              submitLabel="Save calendar"
              error={error}
              pending={pending}
            />
          </div>
        )}
      </Card>
      <p className="text-xs text-ink-faint">
        Dates are stored in the active calendar. Extra calendars appear as
        read-only conversions until you activate one, which converts every
        stored date in one step (blocked with a count if any date will not fit).
      </p>
      <ConfirmDialog
        open={activating !== null}
        onOpenChange={(open) => {
          if (open) return
          setActivating(null)
          activate.reset()
        }}
        title={`Activate ${activating?.name ?? ''}?`}
        description="Every stored date is rewritten in this calendar, keeping its place on the shared timeline that links all calendars."
        confirmLabel="Activate"
        busy={activate.isPending}
        onConfirm={() =>
          activating &&
          activate.mutate({ path: { world_id: worldId, calendar_id: activating.id } })
        }
      >
        <ErrorText>
          {activate.isError ? errorDetail(activate.error, 'Could not activate this calendar') : null}
        </ErrorText>
      </ConfirmDialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (open) return
          setDeleting(null)
          remove.reset()
        }}
        title={`Delete calendar ${deleting?.name ?? ''}?`}
        description="This cannot be undone."
        confirmLabel="Delete"
        danger
        busy={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate({ path: { world_id: worldId, calendar_id: deleting.id } })
        }
      >
        <ErrorText>
          {remove.isError ? errorDetail(remove.error, 'Could not delete this calendar') : null}
        </ErrorText>
      </ConfirmDialog>
    </section>
  )
}
