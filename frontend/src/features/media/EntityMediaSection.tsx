import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteMediaMutation,
  listEntityMediaOptions,
  listEntityMediaQueryKey,
  updateMediaMutation,
  uploadEntityMediaMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { MediaOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import { ErrorText, Label } from '../../components/ui'
import { mediaFileUrl, mediaThumbUrl } from './urls'

type UploadRole = 'portrait' | 'map' | 'gallery'

export default function EntityMediaSection({
  worldId,
  entityId,
  canEdit,
}: {
  worldId: string
  entityId: string
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const fileInput = useRef<HTMLInputElement>(null)
  const [role, setRole] = useState<UploadRole>('gallery')

  const media = useQuery({
    ...listEntityMediaOptions({
      path: { world_id: worldId, entity_id: entityId },
    }),
    // Self-stopping poll: thumbnails arrive from the worker out-of-band.
    refetchInterval: (query) =>
      query.state.data?.some((m) => m.thumb_status === 'pending') ? 2000 : false,
  })
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listEntityMediaQueryKey({
        path: { world_id: worldId, entity_id: entityId },
      }),
    })
  const upload = useMutation({ ...uploadEntityMediaMutation(), onSuccess: invalidate })
  const patch = useMutation({ ...updateMediaMutation(), onSuccess: invalidate })
  const remove = useMutation({ ...deleteMediaMutation(), onSuccess: invalidate })
  const failed = [upload, patch, remove].find((m) => m.isError)

  const items = media.data ?? []
  const maps = items.filter((m) => m.media_role === 'map')
  const gallery = items.filter((m) => m.media_role !== 'map')

  const moveEarlier = (item: MediaOut, group: MediaOut[]) => {
    const index = group.findIndex((m) => m.id === item.id)
    if (index < 1) return
    const previous = group[index - 1]
    // Two PATCHes swap the pair; non-atomic is fine for a manual action.
    patch.mutate({
      path: { world_id: worldId, media_id: item.id },
      body: { sort_order: previous.sort_order },
    })
    patch.mutate({
      path: { world_id: worldId, media_id: previous.id },
      body: { sort_order: item.sort_order },
    })
  }

  return (
    <div className="space-y-3">
      <h2 className="text-sm font-semibold tracking-wide text-stone-500 uppercase">
        Media
      </h2>
      {media.isSuccess && items.length === 0 && (
        <p className="text-sm text-stone-400">No media yet.</p>
      )}
      {maps.map((m) => (
        <figure key={m.id} className="rounded-lg border border-stone-200 bg-white p-2">
          <img
            src={mediaFileUrl(worldId, m.id)}
            alt={m.filename}
            className="w-full rounded-md"
          />
          <figcaption className="mt-1 flex items-center gap-2 text-xs text-stone-500">
            {m.filename} · map
            {canEdit && (
              <MediaControls
                item={m}
                onRole={(value) =>
                  patch.mutate({
                    path: { world_id: worldId, media_id: m.id },
                    body: { media_role: value },
                  })
                }
                onMoveEarlier={() => moveEarlier(m, maps)}
                onDelete={() => {
                  if (window.confirm(`Delete "${m.filename}"?`))
                    remove.mutate({ path: { world_id: worldId, media_id: m.id } })
                }}
              />
            )}
          </figcaption>
        </figure>
      ))}
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
        {gallery.map((m) => (
          <figure key={m.id} className="space-y-1">
            {m.thumb_status === 'pending' ? (
              <div className="flex aspect-square items-center justify-center rounded-md bg-stone-100 text-xs text-stone-400">
                Processing…
              </div>
            ) : (
              <a
                href={mediaFileUrl(worldId, m.id)}
                target="_blank"
                rel="noreferrer"
                aria-label={`open ${m.filename} full size`}
              >
                <img
                  // failed thumbs fall back to the (smaller-rendered) original
                  src={
                    m.thumb_status === 'ready'
                      ? mediaThumbUrl(worldId, m.id)
                      : mediaFileUrl(worldId, m.id)
                  }
                  alt={m.filename}
                  className="aspect-square w-full rounded-md object-cover"
                />
              </a>
            )}
            <figcaption className="flex items-center gap-1 text-xs text-stone-500">
              <span className="truncate">
                {m.media_role === 'portrait' ? `${m.filename} · portrait` : m.filename}
              </span>
              {canEdit && (
                <MediaControls
                  item={m}
                  onRole={(value) =>
                    patch.mutate({
                      path: { world_id: worldId, media_id: m.id },
                      body: { media_role: value },
                    })
                  }
                  onMoveEarlier={() => moveEarlier(m, gallery)}
                  onDelete={() => {
                    if (window.confirm(`Delete "${m.filename}"?`))
                      remove.mutate({ path: { world_id: worldId, media_id: m.id } })
                  }}
                />
              )}
            </figcaption>
          </figure>
        ))}
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2 rounded-md bg-stone-50 p-3">
          <div>
            <Label htmlFor="media-role">Upload as</Label>
            <select
              id="media-role"
              className="rounded border border-stone-300 px-2 py-2 text-sm"
              value={role}
              onChange={(e) => setRole(e.target.value as UploadRole)}
            >
              <option value="gallery">gallery</option>
              <option value="portrait">portrait</option>
              <option value="map">map</option>
            </select>
          </div>
          <input
            ref={fileInput}
            type="file"
            aria-label="Upload image"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="text-sm"
            disabled={upload.isPending}
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (!file) return
              upload.mutate({
                path: { world_id: worldId, entity_id: entityId },
                body: { file, media_role: role },
              })
              e.target.value = '' // allow re-selecting the same file
            }}
          />
          {upload.isPending && (
            <span className="text-sm text-stone-400">Uploading…</span>
          )}
        </div>
      )}
      <ErrorText>
        {failed ? errorDetail(failed.error, 'Media operation failed') : null}
      </ErrorText>
    </div>
  )
}

function MediaControls({
  item,
  onRole,
  onMoveEarlier,
  onDelete,
}: {
  item: MediaOut
  onRole: (role: UploadRole) => void
  onMoveEarlier: () => void
  onDelete: () => void
}) {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1">
      <select
        aria-label={`role ${item.filename}`}
        className="rounded border border-stone-200 px-1 py-0.5 text-xs"
        value={item.media_role}
        onChange={(e) => onRole(e.target.value as UploadRole)}
      >
        <option value="portrait">portrait</option>
        <option value="map">map</option>
        <option value="gallery">gallery</option>
      </select>
      <button
        type="button"
        aria-label={`move ${item.filename} earlier`}
        className="text-stone-300 hover:text-stone-600"
        onClick={onMoveEarlier}
      >
        ↑
      </button>
      <button
        type="button"
        aria-label={`delete ${item.filename}`}
        className="text-stone-300 hover:text-red-600"
        onClick={onDelete}
      >
        Delete {item.filename}
      </button>
    </span>
  )
}
