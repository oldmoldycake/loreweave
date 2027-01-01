import { useId, useRef } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { EntityOut } from '../../api/generated/types.gen'
import { Button, ErrorText, useToast } from '../../components/ui'
import { reason } from './useEntityDraft'

/** Where visitors find an entity that they can see. */
export default function PublicAddress({
  worldSlug,
  entity,
  saving,
  onUpdate,
}: {
  worldSlug: string
  /** As it's saved. */
  entity: EntityOut
  saving: boolean
  /** Gives false if it only waited for one that was running already. */
  onUpdate: () => Promise<boolean>
}) {
  const here = useRef<HTMLDivElement>(null)
  const link = useRef<HTMLAnchorElement>(null)
  const url = `${window.location.origin}/p/${worldSlug}/e/${entity.slug}`

  return (
    <div ref={here}>
      <p className="mb-1 font-display text-sm font-medium text-ink-muted">Public address</p>
      {/* In a new tab, as unsaved text would go with this page. */}
      <a
        ref={link}
        href={url}
        target="_blank"
        rel="noreferrer"
        className="flex min-h-11 items-center rounded text-sm text-primary wrap-anywhere hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {url}
      </a>
      {entity.slug_outdated && (
        <UpdateAddress
          saving={saving}
          onUpdate={onUpdate}
          onUpdated={() => {
            // The button is gone. Someone who is writing by now stays where they are.
            const focused = document.activeElement
            if (focused === document.body || here.current?.contains(focused)) link.current?.focus()
          }}
        />
      )}
    </div>
  )
}

/** On its own, so that an error goes with the button. */
function UpdateAddress({
  saving,
  onUpdate,
  onUpdated,
}: {
  saving: boolean
  onUpdate: () => Promise<boolean>
  onUpdated: () => void
}) {
  const uid = useId()
  const toast = useToast()
  const update = useMutation({
    mutationFn: onUpdate,
    networkMode: 'always', // as for a save
    onSuccess: (isFirst) => {
      if (isFirst) toast.success('Public address updated')
      onUpdated()
    },
  })
  const busy = saving || update.isPending

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        className="mt-1 min-h-11 w-full aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        aria-describedby={`${uid}-error ${uid}-note`}
        // Not `disabled`, which would take the focus away.
        aria-disabled={busy}
        onClick={() => {
          if (!busy) update.mutate()
        }}
      >
        {update.isPending ? 'Updating…' : 'Update public address'}
      </Button>
      <p id={`${uid}-note`} className="mt-1.5 text-xs text-ink-faint">
        The address is from an earlier name. Once it's updated, old links to the page stop working.
      </p>
      <div role="alert">
        <ErrorText id={`${uid}-error`}>{update.isError ? reason(update.error) : null}</ErrorText>
      </div>
    </>
  )
}
