import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router'
import { IconMap, IconPlus } from '@tabler/icons-react'
import {
  createWorldMapMutation,
  deleteWorldMapMutation,
  getWorldMapQueryKey,
  listWorldMapsOptions,
  listWorldMapsQueryKey,
  replaceWorldMapImageMutation,
  updateWorldMapMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { WorldMapListItem } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorText,
  FileInput,
  Input,
  Skeleton,
  SkeletonCards,
  useToast,
} from '../../components/ui'
import { mapPollInterval, useMapPollGaveUp } from './mapPolling'
import { mapThumbUrl } from './urls'
import { useWorldRole } from '../worlds/useWorldRole'

export default function MapsPage() {
  const { worldId } = useParams()
  const { canEdit } = useWorldRole(worldId)
  const [addOpen, setAddOpen] = useState(false)

  const attemptsRef = useRef(0)
  const maps = useQuery({
    ...listWorldMapsOptions({ path: { world_id: worldId! } }),
    refetchInterval: (query) =>
      mapPollInterval(
        query.state.data?.some((m) => m.image_status === 'pending') ?? false,
        attemptsRef.current,
      ),
  })
  const pollGaveUp = useMapPollGaveUp(
    attemptsRef,
    maps.dataUpdatedAt,
    maps.data?.some((m) => m.image_status === 'pending') ?? false,
  )

  if (maps.isPending) return <SkeletonCards />
  if (maps.isError)
    return (
      <div className="px-4 py-10 text-center">
        <ErrorText>{errorDetail(maps.error, 'Could not load maps')}</ErrorText>
      </div>
    )

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <div className="flex items-center justify-between gap-4">
        <h1 className="font-display text-2xl font-semibold text-ink">Maps</h1>
        {canEdit && maps.data.length > 0 && (
          <Button icon={IconPlus} onClick={() => setAddOpen(true)}>
            Add map
          </Button>
        )}
      </div>

      {maps.data.length === 0 ? (
        <EmptyState
          icon={IconMap}
          action={
            canEdit && (
              <Button icon={IconPlus} onClick={() => setAddOpen(true)}>
                Add map
              </Button>
            )
          }
        >
          <span className="mx-auto block max-w-sm">No maps yet — upload a map image. Wonderdraft/Inkarnate PNG exports work great.</span>
        </EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {maps.data.map((map) => (
            <MapCard
              key={map.id}
              worldId={worldId!}
              map={map}
              canEdit={canEdit}
              pollGaveUp={pollGaveUp}
            />
          ))}
        </div>
      )}

      {canEdit && (
        <AddMapDialog worldId={worldId!} open={addOpen} onOpenChange={setAddOpen} />
      )}
    </div>
  )
}

function MapCard({
  worldId,
  map,
  canEdit,
  pollGaveUp,
}: {
  worldId: string
  map: WorldMapListItem
  canEdit: boolean
  pollGaveUp: boolean
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()
  const [renaming, setRenaming] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [name, setName] = useState(map.name)

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: listWorldMapsQueryKey({ path: { world_id: worldId } }),
    })

  const closeRenameAndReset = () => {
    setRenaming(false)
    setName(map.name)
    rename.reset()
  }

  const closeReplaceAndReset = () => {
    setReplacing(false)
    replace.reset()
  }

  const rename = useMutation({
    ...updateWorldMapMutation(),
    onSuccess: async () => {
      await invalidate()
      toast.success('Map renamed')
      closeRenameAndReset()
    },
  })

  const replace = useMutation({
    ...replaceWorldMapImageMutation(),
    onSuccess: async (updated) => {
      // Or the map's own page would start with the old image, if it was open before.
      const path = { world_id: worldId, map_id: map.id }
      queryClient.setQueryData(getWorldMapQueryKey({ path }), updated)
      await invalidate()
      // Pins are stored as normalized [0,1] coordinates against the
      // ORIGINAL image's aspect ratio — a replacement with a different
      // ratio silently shifts every existing pin relative to the art, so
      // warn rather than pretend nothing changed.
      const oldRatio = map.width / map.height
      const newRatio = updated.width / updated.height
      if (Math.abs(oldRatio - newRatio) / oldRatio > 0.01) {
        toast.error('Aspect ratio changed — existing pins may have shifted')
      } else {
        toast.success('Image replaced')
      }
      closeReplaceAndReset()
    },
  })

  const remove = useMutation({
    ...deleteWorldMapMutation(),
    onSuccess: async () => {
      // Shapes elsewhere lost their link here, or went with the map. What's
      // cached is dropped, not only marked stale, so no page shows it first.
      const path = { world_id: worldId }
      for (const _id of ['listMapFeatures', 'listEntityMapFeatures']) {
        queryClient.removeQueries({ queryKey: [{ _id, path }] })
      }
      queryClient.removeQueries({
        queryKey: getWorldMapQueryKey({ path: { ...path, map_id: map.id } }),
      })
      await invalidate()
      toast.success('Map deleted')
      setDeleting(false)
    },
  })

  return (
    <Card className="space-y-3" padding="sm">
      <button
        type="button"
        className="block w-full overflow-hidden rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        onClick={() => navigate(`/worlds/${worldId}/maps/${map.id}`)}
      >
        {map.image_status === 'ready' ? (
          <img
            src={mapThumbUrl(worldId, map.id, map.image_version)}
            alt={map.name}
            className="aspect-video w-full rounded object-cover"
          />
        ) : (
          <Skeleton className="aspect-video w-full" />
        )}
      </button>
      <div className="flex items-start justify-between gap-2">
        <p className="truncate font-display text-sm font-medium text-ink">{map.name}</p>
        {map.image_status === 'pending' && <Badge color="var(--color-note)">Processing</Badge>}
        {map.image_status === 'failed' && <Badge color="var(--color-danger)">Failed</Badge>}
      </div>
      <p className="text-xs text-ink-muted">
        {map.feature_count} {map.feature_count === 1 ? 'feature' : 'features'}
      </p>
      {map.image_status === 'pending' && pollGaveUp && (
        <p className="text-xs text-ink-muted">Still processing. Reload to check again.</p>
      )}
      {canEdit && (
        <div className="flex flex-wrap gap-1">
          <Button variant="ghost" size="sm" onClick={() => setRenaming(true)}>
            Rename
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setReplacing(true)}>
            Replace image
          </Button>
          <Button variant="danger" size="sm" onClick={() => setDeleting(true)}>
            Delete
          </Button>
        </div>
      )}

      <Dialog
        open={renaming}
        onOpenChange={(next) => (next ? setRenaming(true) : closeRenameAndReset())}
        title={`Rename ${map.name}`}
      >
        <div className="space-y-3">
          <Input
            aria-label="map name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <ErrorText>
            {rename.isError ? errorDetail(rename.error, 'Could not rename map') : null}
          </ErrorText>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={closeRenameAndReset}>
              Cancel
            </Button>
            <Button
              disabled={rename.isPending || name.trim() === ''}
              onClick={() =>
                rename.mutate({
                  path: { world_id: worldId, map_id: map.id },
                  body: { name: name.trim() },
                })
              }
            >
              {rename.isPending ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={replacing}
        onOpenChange={(next) => (next ? setReplacing(true) : closeReplaceAndReset())}
        title={`Replace image for ${map.name}`}
      >
        <div className="space-y-3">
          <FileInput
            label="Choose image"
            accept="image/jpeg,image/png,image/webp"
            disabled={replace.isPending}
            onFiles={([file]) =>
              replace.mutate({ path: { world_id: worldId, map_id: map.id }, body: { file } })
            }
          />
          <ErrorText>
            {replace.isError ? errorDetail(replace.error, 'Could not replace image') : null}
          </ErrorText>
        </div>
      </Dialog>

      <ConfirmDialog
        open={deleting}
        onOpenChange={(open) => {
          setDeleting(open)
          remove.reset()
        }}
        title={`Delete ${map.name}?`}
        description="Everything drawn on it goes too, and so do pins and shapes on other maps that only lead here. This cannot be undone."
        confirmLabel="Delete"
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate({ path: { world_id: worldId, map_id: map.id } })}
      >
        <ErrorText>
          {remove.isError ? errorDetail(remove.error, 'Could not delete map') : null}
        </ErrorText>
      </ConfirmDialog>
    </Card>
  )
}

function AddMapDialog({
  worldId,
  open,
  onOpenChange,
}: {
  worldId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()
  const [name, setName] = useState('')

  const closeAndReset = () => {
    onOpenChange(false)
    setName('')
    create.reset()
  }

  const create = useMutation({
    ...createWorldMapMutation(),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({
        queryKey: listWorldMapsQueryKey({ path: { world_id: worldId } }),
      })
      toast.success('Map added')
      closeAndReset()
      navigate(`/worlds/${worldId}/maps/${created.id}`)
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : closeAndReset())}
      title="Add map"
    >
      <div className="space-y-3">
        <Input
          placeholder="Map name"
          aria-label="new map name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <FileInput
          label="Choose image"
          accept="image/jpeg,image/png,image/webp"
          disabled={create.isPending || name.trim() === ''}
          onFiles={([file]) =>
            create.mutate({ path: { world_id: worldId }, body: { name: name.trim(), file } })
          }
        />
        <ErrorText>
          {create.isError ? errorDetail(create.error, 'Could not add map') : null}
        </ErrorText>
      </div>
    </Dialog>
  )
}
