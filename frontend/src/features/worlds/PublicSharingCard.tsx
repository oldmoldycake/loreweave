import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getWorldOptions,
  getWorldQueryKey,
  listEntitiesOptions,
  updateWorldMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, Checkbox, ConfirmDialog, ErrorText, Input, useToast } from '../../components/ui'

/** Owner-only publishing control, mounted on WorldSettingsPage. Turning
 * publishing ON is a direct PATCH — there's nothing to lose. Turning it
 * OFF drops the public link immediately, so it's gated behind a
 * ConfirmDialog instead (pinned copy — see the ConfirmDialog below).
 *
 * The hidden-entity count is a client-side filter over a single entities
 * page (limit 200, the server's max page size — `list_entities`'s
 * `Query(ge=1, le=200)`) rather than a dedicated stats endpoint: fine for
 * a heads-up counter, though it undercounts past the cap on a world with
 * 200+ entities. */
export default function PublicSharingCard({ worldId }: { worldId: string }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [confirmingUnpublish, setConfirmingUnpublish] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])

  const world = useQuery(getWorldOptions({ path: { world_id: worldId } }))
  const entities = useQuery(
    listEntitiesOptions({ path: { world_id: worldId }, query: { limit: 200 } }),
  )

  const update = useMutation({
    ...updateWorldMutation(),
    onSuccess: (data) => {
      queryClient.setQueryData(getWorldQueryKey({ path: { world_id: worldId } }), data)
      setConfirmingUnpublish(false)
      toast.success(data.published ? 'World published' : 'World unpublished')
    },
  })

  if (!world.data) return null

  const publicUrl = `${window.location.origin}/p/${world.data.slug}`
  const hiddenCount = (entities.data?.items ?? []).filter((e) => e.hidden_from_public).length

  return (
    <Card>
      <h2 className="mb-3 font-display font-medium text-ink">Public sharing</h2>
      <Checkbox
        label="Published"
        checked={world.data.published}
        disabled={update.isPending}
        onCheckedChange={(next) => {
          if (next) {
            update.mutate({ path: { world_id: worldId }, body: { published: true } })
          } else {
            setConfirmingUnpublish(true)
          }
        }}
      />
      {world.data.published && (
        <div className="mt-3 space-y-2">
          <div className="flex gap-2">
            <Input
              readOnly
              aria-label="public link"
              value={publicUrl}
              onFocus={(e) => e.target.select()}
            />
            <Button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(publicUrl)
                  setCopied(true)
                  toast.success('Link copied')
                } catch {
                  // select-to-copy via the focused input remains available
                }
              }}
            >
              {copied ? 'Copied' : 'Copy link'}
            </Button>
          </div>
          <p className="text-sm text-ink-muted">{hiddenCount} entities hidden from public</p>
        </div>
      )}
      <ErrorText>
        {update.isError ? errorDetail(update.error, 'Could not update sharing') : null}
      </ErrorText>
      <ConfirmDialog
        open={confirmingUnpublish}
        onOpenChange={setConfirmingUnpublish}
        title="Unpublish this world?"
        description="The public link will stop working immediately."
        confirmLabel="Unpublish"
        danger
        busy={update.isPending}
        onConfirm={() =>
          update.mutate({ path: { world_id: worldId }, body: { published: false } })
        }
      />
    </Card>
  )
}
