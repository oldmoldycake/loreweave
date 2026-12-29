import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { deleteWorldMutation } from '../../api/generated/@tanstack/react-query.gen'
import type { WorldOut } from '../../api/generated/types.gen'
import { errorDetail } from '../../api/errors'
import {
  Button,
  Card,
  ConfirmDialog,
  ErrorText,
  Input,
  Label,
  SectionRule,
  useToast,
} from '../../components/ui'

/** Owner only. There's no undo, so the name has to be typed first. */
export default function DeleteWorldSection({ world }: { world: WorldOut }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  const [typed, setTyped] = useState('')
  const remove = useMutation({
    ...deleteWorldMutation(),
    onSuccess: () => {
      toast.success(`${world.name} was deleted`)
      queryClient.clear()
      navigate('/')
    },
  })
  const entities = `${world.entity_count} ${world.entity_count === 1 ? 'entity' : 'entities'}`

  return (
    <section className="space-y-3" aria-label="delete world">
      <SectionRule>Delete world</SectionRule>
      <Card className="space-y-3">
        <p className="text-sm text-ink-muted">
          Deletes this world for every member: its {entities}, maps, images and timeline. This
          can't be undone.
        </p>
        <Button variant="danger" onClick={() => setConfirming(true)}>
          Delete this world
        </Button>
      </Card>
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open)
          setTyped('')
          remove.reset()
        }}
        title={`Delete ${world.name}?`}
        description="Everything in it will be gone for good."
        confirmLabel="Delete world"
        danger
        busy={remove.isPending}
        confirmDisabled={typed.trim() !== world.name.trim()}
        onConfirm={() => remove.mutate({ path: { world_id: world.id } })}
      >
        <Label htmlFor="confirm-world-name">Type “{world.name}” to confirm</Label>
        <Input
          id="confirm-world-name"
          autoComplete="off"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <ErrorText>
          {remove.isError ? errorDetail(remove.error, 'Could not delete the world') : null}
        </ErrorText>
      </ConfirmDialog>
    </section>
  )
}
