import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router'
import {
  getAuthConfigOptions,
  loginMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText, Input, Label } from '../../components/ui'
import { safeNext } from './nextParam'

export default function LoginPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  const next = safeNext(searchParams.get('next'))
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const config = useQuery(getAuthConfigOptions())
  const showPasswordForm = config.data?.password_auth !== false
  const oidc = config.data?.oidc

  const login = useMutation({
    ...loginMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      navigate(next)
    },
  })

  const ssoHref =
    next !== '/'
      ? `/api/auth/oidc/login?next=${encodeURIComponent(next)}`
      : '/api/auth/oidc/login'

  return (
    <div className="flex min-h-screen items-center justify-center bg-ground px-4">
      <Card className="w-full max-w-sm">
        <h1 className="mb-1 font-display text-xl font-semibold text-ink">Loreweave</h1>
        <p className="mb-6 text-sm text-ink-muted">Log in to your worlds</p>
        {oidc?.enabled && (
          // Plain anchor: the OAuth redirect dance is a full-page
          // navigation, not an XHR.
          <a
            href={ssoHref}
            className="mb-4 block w-full rounded bg-ink px-3.5 py-2 text-center font-display text-sm font-medium text-ground hover:bg-ink/90"
          >
            Continue with {oidc.provider_name}
          </a>
        )}
        {showPasswordForm && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              login.mutate({ body: { email, password } })
            }}
          >
            <div>
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <ErrorText>{login.isError ? errorDetail(login.error) : null}</ErrorText>
            <Button type="submit" className="w-full" disabled={login.isPending}>
              {login.isPending ? 'Logging in…' : 'Log in'}
            </Button>
          </form>
        )}
        {showPasswordForm && (
          <p className="mt-4 text-center text-sm text-ink-muted">
            New here?{' '}
            <Link
              className="font-medium text-primary hover:underline"
              to={next !== '/' ? `/register?next=${encodeURIComponent(next)}` : '/register'}
            >
              Create an account
            </Link>
          </p>
        )}
      </Card>
    </div>
  )
}
