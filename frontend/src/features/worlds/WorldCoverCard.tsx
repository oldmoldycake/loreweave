import { useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteWorldCoverMutation,
  getWorldOptions,
  getWorldQueryKey,
  listWorldsQueryKey,
  uploadWorldCoverMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  ErrorText,
  FileInput,
  SectionRule,
  Skeleton,
  useToast,
} from '../../components/ui'
import { mapPollInterval, useMapPollGaveUp } from '../maps/mapPolling'
import { worldCoverThumbUrl } from './urls'

/** Owner/editor cover management, mounted on WorldSettingsPage (canEdit only).
 *
 * The processing lifecycle is the maps image pipeline's: an upload lands as
 * `cover_status='pending'`, the worker renders the thumb and flips it to
 * `'ready'` (or `'failed'`). We reuse the maps poll seam verbatim
 * (mapPollInterval + useMapPollGaveUp) so the cap/interval and the give-up
 * copy stay identical to every other image-processing surface — this is the
 * one cover site that actively polls; the hub/dashboard/public consumers just
 * read `cover_status` off their own world query and pop the art in once ready.
 *
 * No gray placeholder box for the no-cover state: an empty cover is a line of
 * guidance copy plus the upload control, never a blank framed rectangle. */
export default function WorldCoverCard({ worldId }: { worldId: string }) {
  const queryClient = useQueryClient()
  const toast = useToast()

  const attemptsRef = useRef(0)
  const world = useQuery({
    ...getWorldOptions({ path: { world_id: worldId } }),
    refetchInterval: (query) =>
      mapPollInterval(query.state.data?.cover_status === 'pending', attemptsRef.current),
  })
  const pollGaveUp = useMapPollGaveUp(
    attemptsRef,
    world.dataUpdatedAt,
    world.data?.cover_status === 'pending',
  )

  // Covers surface on the hub cards (listWorlds), the dashboard and the public
  // first page (each world's own query). Upload returns the fresh WorldOut so we
  // seed getWorld directly (kicks off the poll); the hub list just needs
  // marking stale so it re-reads cover_status on its next mount.
  const invalidateHub = () =>
    queryClient.invalidateQueries({ queryKey: listWorldsQueryKey() })

  const upload = useMutation({
    ...uploadWorldCoverMutation(),
    onSuccess: (data) => {
      queryClient.setQueryData(getWorldQueryKey({ path: { world_id: worldId } }), data)
      void invalidateHub()
      toast.success('Cover uploaded — processing')
    },
  })

  const remove = useMutation({
    ...deleteWorldCoverMutation(),
    onSuccess: async () => {
      // 204, no body — refetch getWorld to clear cover_status back to null.
      await queryClient.invalidateQueries({
        queryKey: getWorldQueryKey({ path: { world_id: worldId } }),
      })
      void invalidateHub()
      toast.success('Cover removed')
    },
  })

  if (!world.data) return null

  const status = world.data.cover_status
  const busy = upload.isPending || remove.isPending
  const errorMessage = upload.isError
    ? errorDetail(upload.error, 'Could not upload cover')
    : remove.isError
      ? errorDetail(remove.error, 'Could not remove cover')
      : null

  return (
    <section className="space-y-3" aria-label="cover image">
      <SectionRule>Cover image</SectionRule>
      <Card className="space-y-3">
        {status === 'ready' && (
          <img
            src={worldCoverThumbUrl(worldId, world.data.cover_version)}
            alt="World cover"
            className="aspect-video w-full rounded object-cover"
          />
        )}
        {status === 'pending' && (
          <div className="space-y-2">
            <Skeleton className="aspect-video w-full" />
            <p className="text-sm text-ink-muted">
              {pollGaveUp
                ? 'Still processing. Reload to check again.'
                : 'Processing cover image…'}
            </p>
          </div>
        )}
        {status === 'failed' && (
          <ErrorText>The cover image could not be processed. Try uploading another.</ErrorText>
        )}
        {!status && (
          <p className="text-sm text-ink-muted">
            Add a cover image — it banners this world across its dashboard and public page.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <FileInput
            label={status ? 'Replace cover' : 'Upload cover'}
            accept="image/jpeg,image/png,image/webp"
            disabled={busy}
            onFiles={([file]) => upload.mutate({ path: { world_id: worldId }, body: { file } })}
          />
          {status && (
            <Button
              variant="danger"
              size="sm"
              disabled={busy}
              onClick={() => remove.mutate({ path: { world_id: worldId } })}
            >
              Remove
            </Button>
          )}
        </div>
        <ErrorText>{errorMessage}</ErrorText>
      </Card>
    </section>
  )
}
