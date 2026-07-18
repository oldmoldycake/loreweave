import type { ReactNode } from 'react'
import { Toast as BaseToast } from '@base-ui/react/toast'
import { IconX } from '@tabler/icons-react'

function ToastList() {
  const { toasts } = BaseToast.useToastManager()
  return toasts.map((toast) => {
    const variant = toast.type === 'error' ? 'error' : 'success'
    return (
      <BaseToast.Root
        key={toast.id}
        toast={toast}
        data-toast-variant={variant}
        className={`pointer-events-auto flex w-80 items-start justify-between gap-3 rounded border border-hairline bg-surface p-3 shadow-lg transition-[opacity,transform] duration-200 data-[ending-style]:translate-y-2 data-[ending-style]:opacity-0 data-[starting-style]:translate-y-2 data-[starting-style]:opacity-0 motion-reduce:transition-none ${
          variant === 'error' ? 'border-l-4 border-l-danger' : 'border-l-4 border-l-primary'
        }`}
      >
        <BaseToast.Title className="text-sm text-ink">{toast.title}</BaseToast.Title>
        <BaseToast.Close
          aria-label="Dismiss notification"
          className="rounded p-0.5 text-ink-faint hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <IconX size={14} aria-hidden />
        </BaseToast.Close>
      </BaseToast.Root>
    )
  })
}

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <BaseToast.Provider timeout={4000} limit={3}>
      {children}
      <BaseToast.Portal>
        <BaseToast.Viewport className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col items-end gap-2">
          <ToastList />
        </BaseToast.Viewport>
      </BaseToast.Portal>
    </BaseToast.Provider>
  )
}

export function useToast() {
  const manager = BaseToast.useToastManager()
  return {
    success: (message: string) => manager.add({ title: message, type: 'success' }),
    error: (message: string) => manager.add({ title: message, type: 'error' }),
  }
}
