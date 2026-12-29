import { PageError } from '../../components/ui'
import { useMe } from '../auth/useAuth'
import AccountsSection from './AccountsSection'
import SignUpSection from './SignUpSection'

export default function AdminPage() {
  const me = useMe()
  if (!me.data) return null
  if (!me.data.is_admin)
    return <PageError heading="Admins only" message="Your account isn't an admin on this server." />

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <h1 className="font-display text-2xl font-semibold text-ink">Admin</h1>
      <SignUpSection />
      <AccountsSection myId={me.data.id} />
    </div>
  )
}
