import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { changeEmailMutation } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, ErrorText, Input, Label, useToast } from '../../components/ui'
import { PasswordField } from '../auth/PasswordField'
import { emailError, requiredError } from '../forms/validation'

/** `byLink`: the server emails a link to the new address, and it counts once
 * that is opened (see ConfirmEmailPage). */
export default function ChangeEmailForm({ email, byLink }: { email: string; byLink: boolean }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [next, setNext] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ next?: string | null; password?: string | null }>({})
  const nextRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const change = useMutation({
    ...changeEmailMutation(),
    onSuccess: async (result) => {
      setPassword('')
      if (result.email_sent) return
      setNext('')
      toast.success('Email changed')
      await queryClient.invalidateQueries()
    },
  })

  if (change.data?.email_sent) {
    return (
      <div className="space-y-4">
        <p role="status" className="text-sm text-ink-muted">
          We sent a link to <span className="font-medium text-ink">{next.trim()}</span>. Open it
          within a day to confirm the address. Until then you still log in with {email}.
        </p>
        <Button variant="secondary" onClick={() => change.reset()}>
          Use another address
        </Button>
      </div>
    )
  }

  return (
    <form
      className="max-w-sm space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        const found = {
          next:
            emailError('New email', next) ??
            (next.trim().toLowerCase() === email ? 'This is already your email.' : null),
          password: requiredError('Your password', password),
        }
        setErrors(found)
        if (found.next) {
          nextRef.current?.focus()
          return
        }
        if (found.password) {
          passwordRef.current?.focus()
          return
        }
        change.mutate({ body: { email: next.trim(), password } })
      }}
    >
      {/* Tells password managers which saved login the password is from. */}
      <input type="text" autoComplete="username" value={email} readOnly hidden />
      <div>
        <Label htmlFor="new-email">New email</Label>
        <Input
          id="new-email"
          ref={nextRef}
          type="email"
          autoComplete="email"
          required
          value={next}
          onChange={(e) => {
            setNext(e.target.value)
            setErrors((p) => ({ ...p, next: null }))
          }}
          error={!!errors.next}
          aria-describedby={errors.next ? 'new-email-error' : undefined}
        />
        <ErrorText id="new-email-error">{errors.next}</ErrorText>
      </div>
      <PasswordField
        id="email-password"
        label="Your password"
        ref={passwordRef}
        value={password}
        onChange={(value) => {
          setPassword(value)
          setErrors((p) => ({ ...p, password: null }))
        }}
        error={errors.password}
      />
      <p className="text-sm text-ink-muted">
        {byLink
          ? "We'll send a link to the new address, to check that it's yours."
          : "You'll log in with the new address from then on."}
      </p>
      <ErrorText>{change.isError ? errorDetail(change.error) : null}</ErrorText>
      <Button type="submit" disabled={change.isPending}>
        {change.isPending ? 'Saving…' : 'Change email'}
      </Button>
    </form>
  )
}
