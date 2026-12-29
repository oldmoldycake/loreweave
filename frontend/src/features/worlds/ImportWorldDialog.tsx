import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import {
  importWorldMutation,
  listWorldsQueryKey,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Dialog, ErrorText, FileInput, useToast } from '../../components/ui'

/** Makes a new world out of a file from ExportWorldSection. */
export default function ImportWorldDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const importWorld = useMutation({
    ...importWorldMutation(),
    onSuccess: async (world) => {
      await queryClient.invalidateQueries({ queryKey: listWorldsQueryKey() })
      onOpenChange(false)
      toast.success(`${world.name} was imported`)
      navigate(`/worlds/${world.id}`)
    },
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Closing wouldn't stop it, and the page would change by itself later.
        if (importWorld.isPending) return
        importWorld.reset()
        onOpenChange(next)
      }}
      title="Import world"
    >
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">
          Choose a file that was exported from Loreweave, here or on another server. It becomes a
          new world that only you can see.
        </p>
        <ErrorText>
          {importWorld.isError ? errorDetail(importWorld.error, 'Could not import the world') : null}
        </ErrorText>
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={importWorld.isPending}
            onClick={() => {
              importWorld.reset()
              onOpenChange(false)
            }}
          >
            Cancel
          </Button>
          <FileInput
            label={importWorld.isPending ? 'Importing…' : 'Choose file'}
            variant="primary"
            accept=".zip,application/zip"
            disabled={importWorld.isPending}
            onFiles={([file]) => importWorld.mutate({ body: { file } })}
          />
        </div>
        {importWorld.isPending && (
          <p role="status" className="text-sm text-ink-muted">
            This can take a few minutes for a world with many images. Keep this page open.
          </p>
        )}
      </div>
    </Dialog>
  )
}
