import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router'
import { resetPasswordMutation } from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { BrandMark, Button, Card, ErrorText, LinkButton } from '../../components/ui'
import { passwordError } from '../forms/validation'
import { PasswordField } from './PasswordField'

/** Where a reset link leads. The token comes after the '#', which browsers
 * never send to a server. */
export default function ResetPasswordPage() {
  const token = useLocation().hash.slice(1)
  const queryClient = useQueryClient()
  const [password, setPassword] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const reset = useMutation({
    ...resetPasswordMutation(),
    // Every session of the account has ended, one in this browser included.
    onSuccess: () => queryClient.clear(),
  })

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ground px-4">
      <BrandMark />
      <Card className="mt-6 w-full max-w-sm">
        <h1 className="mb-4 font-display text-xl font-semibold text-ink">Choose a new password</h1>
        {reset.isSuccess ? (
          <div role="status" className="space-y-4 text-sm text-ink-muted">
            <p>Your password was changed, and you were logged out everywhere.</p>
            <LinkButton to="/login" className="w-full">
              Log in
            </LinkButton>
          </div>
        ) : token ? (
          <form
            className="space-y-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              const error = passwordError(password)
              setFieldError(error)
              if (error) {
                passwordRef.current?.focus()
                return
              }
              reset.mutate({ body: { token, new_password: password } })
            }}
          >
            <PasswordField
              id="new-password"
              label="New password"
              isNew
              ref={passwordRef}
              value={password}
              onChange={(value) => {
                setPassword(value)
                setFieldError(null)
              }}
              error={fieldError}
            />
            {reset.isError && (
              <div>
                <ErrorText>{errorDetail(reset.error)}</ErrorText>
                <Link className="text-sm text-primary hover:underline" to="/forgot-password">
                  Get a new link
                </Link>
              </div>
            )}
            <Button type="submit" className="w-full" disabled={reset.isPending}>
              {reset.isPending ? 'Saving…' : 'Save password'}
            </Button>
          </form>
        ) : (
          <p className="text-sm text-ink-muted">
            This link is incomplete. Copy all of it from the message, or{' '}
            <Link className="font-medium text-primary hover:underline" to="/forgot-password">
              get a new one
            </Link>
            .
          </p>
        )}
      </Card>
    </div>
  )
}
