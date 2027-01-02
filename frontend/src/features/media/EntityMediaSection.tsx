import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Menu } from '@base-ui/react/menu'
import {
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconDotsVertical,
  IconPhoto,
  IconTrash,
} from '@tabler/icons-react'
import {
  deleteMediaMutation,
  listEntityMediaOptions,
  listEntityMediaQueryKey,
  updateMediaMutation,
  uploadEntityMediaMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import type { MediaOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  FileInput,
  Label,
  SectionRule,
  Select,
  Skeleton,
  SkeletonRows,
  useToast,
} from '../../components/ui'
import { mediaFileUrl, mediaThumbUrl } from './urls'

type UploadRole = 'portrait' | 'map' | 'gallery'

const UPLOAD_ROLE_ITEMS = [
  { value: 'gallery', label: 'gallery' },
  { value: 'portrait', label: 'portrait' },
  { value: 'map', label: 'map' },
]

const CONTROL_ROLE_ITEMS = [
  { value: 'portrait', label: 'portrait' },
  { value: 'map', label: 'map' },
  { value: 'gallery', label: 'gallery' },
]

// Kebab-menu popup + item styling, matched to the Select popup idiom (same
// tokens, positioning offset, and enter/exit transition) so the app's one
// Menu pattern reads identically to its Selects.
const MENU_POPUP =
  'min-w-44 rounded border border-hairline bg-surface py-1 shadow-lg transition-[opacity,transform] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none'
const MENU_ITEM =
  'flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-sm text-ink outline-none select-none data-[highlighted]:bg-primary/10 data-[highlighted]:text-primary'
// One figure frame shared by the wide map card and the gallery grid cells.
const FIGURE_FRAME = 'space-y-2 rounded border border-hairline bg-surface p-2'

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
  const toast = useToast()
  const [role, setRole] = useState<UploadRole>('gallery')
  const [deleting, setDeleting] = useState<MediaOut | null>(null)
  const [showUpload, setShowUpload] = useState(false)
  // An upload can be refused after someone has gone on to another page.
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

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
  const upload = useMutation({
    ...uploadEntityMediaMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Media uploaded')
    },
    onError: (error, { body }) => {
      if (here.current) return
      toast.error(`Could not upload ${(body.file as File).name}: ${errorDetail(error)}`)
    },
  })
  const patch = useMutation({ ...updateMediaMutation() })
  const remove = useMutation({
    ...deleteMediaMutation(),
    onSuccess: () => {
      invalidate()
      toast.success('Media deleted')
      setDeleting(null)
    },
  })
  const failed = [upload, patch].find((m) => m.isError)

  const items = media.data ?? []
  const maps = items.filter((m) => m.media_role === 'map')
  const gallery = items.filter((m) => m.media_role !== 'map')

  // The two PATCHes are sequenced, not fired together: sharing one useMutation
  // meant isPending/isError reflected only the last to settle, so a failed
  // FIRST write showed no error and left the pair with the same sort_order.
  // Awaiting also keeps the half-applied order unobservable — one invalidate,
  // after both writes land.
  const swapOrder = async (a: MediaOut, b: MediaOut) => {
    try {
      await patch.mutateAsync({
        path: { world_id: worldId, media_id: a.id },
        body: { sort_order: b.sort_order },
      })
      await patch.mutateAsync({
        path: { world_id: worldId, media_id: b.id },
        body: { sort_order: a.sort_order },
      })
    } catch {
      // Mutation state already surfaces the error via the ErrorText chain.
    } finally {
      invalidate()
    }
  }

  const moveEarlier = (item: MediaOut, group: MediaOut[]) => {
    const index = group.findIndex((m) => m.id === item.id)
    if (index < 1) return
    void swapOrder(item, group[index - 1])
  }

  const moveLater = (item: MediaOut, group: MediaOut[]) => {
    const index = group.findIndex((m) => m.id === item.id)
    if (index === -1 || index >= group.length - 1) return
    void swapOrder(item, group[index + 1])
  }

  return (
    <div className="space-y-3">
      <SectionRule
        action={
          canEdit && !showUpload ? (
            <Button variant="ghost" onClick={() => setShowUpload(true)}>
              Add image
            </Button>
          ) : undefined
        }
      >
        Media
      </SectionRule>
      {media.isPending && <SkeletonRows count={2} />}
      {media.isSuccess && items.length === 0 && !canEdit && (
        <p className="text-sm text-ink-muted">No media to show.</p>
      )}
      {media.isSuccess && items.length === 0 && canEdit && !showUpload && (
        <EmptyState icon={IconPhoto}>
          No media yet — add the first image
        </EmptyState>
      )}
      {maps.map((m) => (
        <figure key={m.id} className={FIGURE_FRAME}>
          <img
            src={mediaFileUrl(worldId, m.id)}
            alt={m.filename}
            className="w-full rounded"
          />
          <figcaption className="flex items-center gap-2 text-xs text-ink-muted">
            <span className="truncate">{m.filename} · map</span>
            {canEdit && (
              <MediaControls
                item={m}
                onRole={(value) =>
                  patch.mutate(
                    {
                      path: { world_id: worldId, media_id: m.id },
                      body: { media_role: value },
                    },
                    { onSuccess: () => invalidate() },
                  )
                }
                onMoveEarlier={() => moveEarlier(m, maps)}
                onMoveLater={() => moveLater(m, maps)}
                onDelete={() => setDeleting(m)}
              />
            )}
          </figcaption>
        </figure>
      ))}
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
        {gallery.map((m) => (
          <figure key={m.id} className={FIGURE_FRAME}>
            {m.thumb_status === 'pending' ? (
              <div className="relative">
                <Skeleton className="aspect-square w-full" />
                <span className="sr-only">Processing thumbnail</span>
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
                  className="aspect-square w-full rounded object-cover"
                />
              </a>
            )}
            <figcaption className="flex items-center gap-1 text-xs text-ink-muted">
              <span className="truncate">
                {m.media_role === 'portrait' ? `${m.filename} · portrait` : m.filename}
              </span>
              {canEdit && (
                <MediaControls
                  item={m}
                  onRole={(value) =>
                    patch.mutate(
                      {
                        path: { world_id: worldId, media_id: m.id },
                        body: { media_role: value },
                      },
                      { onSuccess: () => invalidate() },
                    )
                  }
                  onMoveEarlier={() => moveEarlier(m, gallery)}
                  onMoveLater={() => moveLater(m, gallery)}
                  onDelete={() => setDeleting(m)}
                />
              )}
            </figcaption>
          </figure>
        ))}
      </div>
      {canEdit && showUpload && (
        <Card padding="sm" className="flex flex-wrap items-end gap-2">
          <div>
            <Label htmlFor="media-role">Upload as</Label>
            <Select
              size="sm"
              id="media-role"
              items={UPLOAD_ROLE_ITEMS}
              value={role}
              onValueChange={(v) => setRole(v as UploadRole)}
            />
          </div>
          <FileInput
            label="Upload image"
            accept="image/jpeg,image/png,image/webp,image/gif"
            disabled={upload.isPending}
            onFiles={([file]) => {
              upload.mutate({
                path: { world_id: worldId, entity_id: entityId },
                body: { file, media_role: role },
              })
            }}
          />
          {upload.isPending && (
            <span className="text-sm text-ink-faint">Uploading…</span>
          )}
        </Card>
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (open) return
          setDeleting(null)
          remove.reset()
        }}
        title={`Delete ${deleting?.filename ?? ''}?`}
        description="The file and its thumbnail will be removed."
        confirmLabel="Delete"
        danger
        busy={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate({ path: { world_id: worldId, media_id: deleting.id } })
        }
      >
        <ErrorText>
          {remove.isError ? errorDetail(remove.error, 'Could not delete this file') : null}
        </ErrorText>
      </ConfirmDialog>
      <ErrorText>
        {failed ? errorDetail(failed.error, 'Media operation failed') : null}
      </ErrorText>
    </div>
  )
}

// A single per-item kebab replaces the old inline cluster (role Select + three
// IconButtons) that overflowed grid cells on mobile. Every action it held —
// set role, move earlier/later, delete — stays available inside the menu.
function MediaControls({
  item,
  onRole,
  onMoveEarlier,
  onMoveLater,
  onDelete,
}: {
  item: MediaOut
  onRole: (role: UploadRole) => void
  onMoveEarlier: () => void
  onMoveLater: () => void
  onDelete: () => void
}) {
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`actions for ${item.filename}`}
        className="ml-auto inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded text-ink-muted transition-colors hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <IconDotsVertical size={16} aria-hidden />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={4} className="z-50 outline-none">
          <Menu.Popup className={MENU_POPUP}>
            <Menu.RadioGroup
              value={item.media_role}
              onValueChange={(value) => onRole(value as UploadRole)}
            >
              <Menu.GroupLabel className="px-3 py-1 text-xs font-medium text-ink-faint">
                Role
              </Menu.GroupLabel>
              {CONTROL_ROLE_ITEMS.map((r) => (
                <Menu.RadioItem
                  key={r.value}
                  value={r.value}
                  className={`${MENU_ITEM} justify-between`}
                >
                  {r.label}
                  <Menu.RadioItemIndicator className="text-primary">
                    <IconCheck size={14} aria-hidden />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            <Menu.Separator className="my-1 h-px bg-hairline" />
            <Menu.Item className={MENU_ITEM} onClick={onMoveEarlier}>
              <IconArrowUp size={14} aria-hidden />
              Move earlier
            </Menu.Item>
            <Menu.Item className={MENU_ITEM} onClick={onMoveLater}>
              <IconArrowDown size={14} aria-hidden />
              Move later
            </Menu.Item>
            <Menu.Separator className="my-1 h-px bg-hairline" />
            <Menu.Item
              className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-sm text-danger outline-none select-none data-[highlighted]:bg-danger/10 data-[highlighted]:text-danger"
              onClick={onDelete}
            >
              <IconTrash size={14} aria-hidden />
              Delete
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
