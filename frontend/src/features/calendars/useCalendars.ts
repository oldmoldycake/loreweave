import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listCalendarsOptions } from '../../api/generated/@tanstack/react-query.gen'
import type { CalendarOut } from '../../api/generated/types.gen'
import { type StoredCalendarDef, engineDefFrom } from './engine'

export function useCalendars(worldId: string | undefined) {
  return useQuery({
    ...listCalendarsOptions({ path: { world_id: worldId! } }),
    enabled: !!worldId,
  })
}

/** The world's single active calendar (engine form) plus the anchored
 * extras (raw, for read-only conversion display). While loading, calendar
 * is null — date UI renders numeric fallbacks, never errors out. */
export function useActiveCalendar(worldId: string | undefined): {
  calendar: StoredCalendarDef | null
  raw: CalendarOut | null
  extras: CalendarOut[]
  isPending: boolean
  isError: boolean
} {
  const query = useCalendars(worldId)
  const raw = query.data?.find((c) => c.is_active) ?? null
  const calendar = useMemo(() => (raw ? engineDefFrom(raw) : null), [raw])
  return {
    calendar,
    raw,
    extras: (query.data ?? []).filter((c) => !c.is_active),
    isPending: query.isPending,
    isError: query.isError,
  }
}
