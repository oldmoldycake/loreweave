import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getWorldOptions,
  getWorldQueryKey,
  updateWorldMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  ErrorText,
  Input,
  SectionRule,
  useToast,
} from '../../components/ui'

/** Owner-only publishing control, mounted on WorldSettingsPage. Turning
 * publishing ON is a direct PATCH — there's nothing to lose. Turning it
 * OFF drops the public link immediately, so it's gated behind a
 * ConfirmDialog instead (pinned copy — see the ConfirmDialog below).
 *
 * The hidden-entity count comes straight from `WorldOut.hidden_entity_count`
 * — a server-computed, exact count — so it's just as accurate on a
 * 200+-entity world as a five-entity one. */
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
  const hiddenCount = world.data.hidden_entity_count

  return (
    <section className="space-y-3" aria-label="public sharing">
      <SectionRule>Public sharing</SectionRule>
      <Card>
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
                className="shrink-0 whitespace-nowrap"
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
            <p className="text-sm text-ink-muted">
              {hiddenCount} {hiddenCount === 1 ? 'entity' : 'entities'} hidden from public
            </p>
          </div>
        )}
        <ErrorText>
          {update.isError ? errorDetail(update.error, 'Could not update sharing') : null}
        </ErrorText>
      </Card>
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
    </section>
  )
}
