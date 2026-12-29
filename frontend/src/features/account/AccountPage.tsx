import { useQuery } from '@tanstack/react-query'
import { getAuthConfigOptions } from '../../api/generated/@tanstack/react-query.gen'
import { Card, SectionRule } from '../../components/ui'
import { useMe } from '../auth/useAuth'
import ChangePasswordForm from './ChangePasswordForm'
import DeleteAccountSection from './DeleteAccountSection'

export default function AccountPage() {
  const me = useMe()
  const config = useQuery(getAuthConfigOptions())
  if (!me.data || config.isPending) return null
  const usesPassword = config.data?.password_auth !== false && me.data.has_password

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <div>
        <h1 className="font-display text-2xl font-semibold text-ink">Your account</h1>
        <p className="mt-1 text-sm text-ink-muted">
          {me.data.display_name} · {me.data.email}
        </p>
      </div>
      <section className="space-y-3" aria-label="password">
        <SectionRule>Password</SectionRule>
        <Card>
          {usesPassword ? (
            <ChangePasswordForm email={me.data.email} />
          ) : (
            <p className="text-sm text-ink-muted">
              You sign in with {config.data?.oidc.provider_name ?? 'SSO'}, so there's no password
              here.
            </p>
          )}
        </Card>
      </section>
      <DeleteAccountSection email={me.data.email} usesPassword={usesPassword} />
    </div>
  )
}
