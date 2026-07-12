import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router'
import {
  getAuthConfigOptions,
  registerMutation,
} from '../../api/generated/@tanstack/react-query.gen'
import { errorDetail } from '../../api/errors'
import { Button, Card, ErrorText, Input, Label } from '../../components/ui'
import { safeNext } from './nextParam'

export default function RegisterPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  const next = safeNext(searchParams.get('next'))
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const config = useQuery(getAuthConfigOptions())
  const showPasswordForm = config.data?.password_auth !== false

  const register = useMutation({
    ...registerMutation(),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      navigate(next)
    },
  })

  const loginHref = next !== '/' ? `/login?next=${encodeURIComponent(next)}` : '/login'

  return (
    <div className="flex min-h-screen items-center justify-center bg-stone-50 px-4">
      <Card className="w-full max-w-sm">
        <h1 className="mb-1 text-xl font-semibold text-stone-900">Create your account</h1>
        <p className="mb-6 text-sm text-stone-500">Start weaving worlds</p>
        {showPasswordForm ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              register.mutate({
                body: { display_name: displayName, email, password },
              })
            }}
          >
            <div>
              <Label htmlFor="display_name">Display name</Label>
              <Input
                id="display_name"
                required
                maxLength={120}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </div>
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
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <ErrorText>{register.isError ? errorDetail(register.error) : null}</ErrorText>
            <Button type="submit" className="w-full" disabled={register.isPending}>
              {register.isPending ? 'Creating…' : 'Create account'}
            </Button>
          </form>
        ) : (
          <p className="text-sm text-stone-600">
            Registration uses your identity provider.{' '}
            <Link className="font-medium text-indigo-600 hover:underline" to={loginHref}>
              Log in
            </Link>{' '}
            to continue with SSO.
          </p>
        )}
        {showPasswordForm && (
          <p className="mt-4 text-center text-sm text-stone-500">
            Already have an account?{' '}
            <Link className="font-medium text-indigo-600 hover:underline" to={loginHref}>
              Log in
            </Link>
          </p>
        )}
      </Card>
    </div>
  )
}
