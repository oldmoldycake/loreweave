import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import {
  forgotPasswordMutation,
  getAuthConfigOptions,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { BrandMark, Button, Card, ErrorText, Input, Label } from '../../components/ui'
import { emailError } from '../forms/validation'

export default function ForgotPasswordPage() {
  const config = useQuery(getAuthConfigOptions())
  const [email, setEmail] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const forgot = useMutation(forgotPasswordMutation())

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ground px-4">
      <BrandMark />
      <Card className="mt-6 w-full max-w-sm">
        <h1 className="mb-4 font-display text-xl font-semibold text-ink">Reset your password</h1>
        {forgot.isSuccess ? (
          <p role="status" className="text-sm text-ink-muted">
            If <span className="font-medium text-ink">{email.trim()}</span> has an account with a
            password, a link is on its way. It works once, for an hour.
          </p>
        ) : config.data && !config.data.password_reset_email ? (
          <p className="text-sm text-ink-muted">
            This server can't send emails. Ask the person who runs it for a reset link.
          </p>
        ) : (
          <form
            className="space-y-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              const error = emailError('Email', email)
              setFieldError(error)
              if (error) {
                emailRef.current?.focus()
                return
              }
              forgot.mutate({ body: { email: email.trim() } })
            }}
          >
            <p className="text-sm text-ink-muted">We'll email you a link to choose a new one.</p>
            <div>
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                ref={emailRef}
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  setFieldError(null)
                }}
                error={!!fieldError}
                aria-describedby={fieldError ? 'email-error' : undefined}
              />
              <ErrorText id="email-error">{fieldError}</ErrorText>
            </div>
            <ErrorText>{forgot.isError ? errorDetail(forgot.error) : null}</ErrorText>
            <Button type="submit" className="w-full" disabled={forgot.isPending}>
              {forgot.isPending ? 'Sending…' : 'Send link'}
            </Button>
          </form>
        )}
        <p className="mt-4 border-t border-dashed border-hairline pt-4 text-center text-sm">
          <Link className="font-medium text-primary hover:underline" to="/login">
            Back to login
          </Link>
        </p>
      </Card>
    </div>
  )
}
