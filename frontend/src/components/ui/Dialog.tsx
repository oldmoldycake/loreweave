import type { ReactNode } from 'react'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Button } from './Button'

const BACKDROP =
  'fixed inset-0 bg-ink/40 transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 motion-reduce:transition-none'
const POPUP =
  'fixed top-1/2 left-1/2 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded border border-hairline bg-surface p-6 shadow-xl transition-[opacity,transform] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 motion-reduce:transition-none'

export function Dialog({
  open,
  onOpenChange,
  title,
  children,
  className = '',
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: ReactNode
  className?: string
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={BACKDROP} />
        <BaseDialog.Popup className={`${POPUP} ${className}`}>
          <BaseDialog.Title className="mb-3 font-display text-lg font-semibold text-ink">
            {title}
          </BaseDialog.Title>
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  danger = false,
  busy = false,
  confirmDisabled = false,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean, eventDetails?: unknown) => void
  title: string
  description?: string
  confirmLabel: string
  onConfirm: () => void
  danger?: boolean
  busy?: boolean
  /** Keeps the confirm button off, but not Cancel, until `children` (such as
   * a "type the name" field) are filled in. */
  confirmDisabled?: boolean
  children?: ReactNode
}) {
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next, eventDetails) => {
        // Escape included: until the answer is in, there's nothing to go back to,
        // and a refusal has to have a place to show up.
        if (!busy) onOpenChange(next, eventDetails)
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={BACKDROP} />
        <AlertDialog.Popup className={POPUP}>
          <AlertDialog.Title className="mb-2 font-display text-lg font-semibold text-ink">
            {title}
          </AlertDialog.Title>
          {description && (
            <AlertDialog.Description className="mb-4 text-sm text-ink-muted">
              {description}
            </AlertDialog.Description>
          )}
          {children}
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Close
              render={<Button variant="ghost" disabled={busy} />}
            >
              Cancel
            </AlertDialog.Close>
            <Button
              onClick={onConfirm}
              disabled={busy || confirmDisabled}
              variant={danger ? 'danger-solid' : 'primary'}
            >
              {confirmLabel}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
