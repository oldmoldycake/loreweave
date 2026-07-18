import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router'
import AppLayout from './AppLayout'
import NotFoundPage from './components/NotFoundPage'
import LoginPage from './features/auth/LoginPage'
import RegisterPage from './features/auth/RegisterPage'
import RequireAuth from './features/auth/RequireAuth'
import EntityBrowserPage from './features/entities/EntityBrowserPage'
import EntityDetailPage from './features/entities/EntityDetailPage'
import JoinPage from './features/invitations/JoinPage'
import PublicEntitiesPage from './features/public/PublicEntitiesPage'
import PublicEntityPage from './features/public/PublicEntityPage'
import PublicGraphPage from './features/public/PublicGraphPage'
import PublicLayout from './features/public/PublicLayout'
import PublicTimelinePage from './features/public/PublicTimelinePage'
import TypeManagerPage from './features/types/TypeManagerPage'
import WorldDashboardPage from './features/worlds/WorldDashboardPage'
import WorldListPage from './features/worlds/WorldListPage'
import WorldSettingsPage from './features/worlds/WorldSettingsPage'
import { SkeletonShell } from './components/ui'

// Route-split the two heavyweight bundles: the graph canvas (d3-force/d3-zoom)
// and the CodeMirror editor only load when their screens are visited.
const GraphPage = lazy(() => import('./features/graph/GraphPage'))
const EntityFormPage = lazy(() => import('./features/entities/EntityFormPage'))
const TimelinePage = lazy(() => import('./features/timeline/TimelinePage'))

export default function App() {
  return (
    <Suspense fallback={<SkeletonShell />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/join/:token" element={<JoinPage />} />
        {/* No auth gate: mounts outside the authenticated layout so an
            `/api/auth/me` failure never redirects a public visitor to
            /login. World-not-found / not-published both 404 inside
            PublicLayout itself. */}
        <Route path="/p/:worldSlug" element={<PublicLayout />}>
          <Route index element={<PublicEntitiesPage />} />
          <Route path="e/:entitySlug" element={<PublicEntityPage />} />
          <Route path="graph" element={<PublicGraphPage />} />
          <Route path="timeline" element={<PublicTimelinePage />} />
        </Route>
        {/* Sits beside /login and /p (i.e. before the authed tree below) so
            it wins path-matching ties for any otherwise-unmatched route —
            including a typo'd /p/* path — without ever passing through
            RequireAuth. */}
        <Route path="*" element={<NotFoundPage />} />
        <Route
          element={
            <RequireAuth>
              <AppLayout />
            </RequireAuth>
          }
        >
          <Route path="/" element={<WorldListPage />} />
          <Route path="/worlds/:worldId" element={<WorldDashboardPage />} />
          <Route path="/worlds/:worldId/settings" element={<WorldSettingsPage />} />
          <Route path="/worlds/:worldId/graph" element={<GraphPage />} />
          <Route path="/worlds/:worldId/timeline" element={<TimelinePage />} />
          <Route path="/worlds/:worldId/types" element={<TypeManagerPage />} />
          <Route path="/worlds/:worldId/entities" element={<EntityBrowserPage />} />
          <Route
            path="/worlds/:worldId/entities/new"
            element={<EntityFormPage mode="create" />}
          />
          <Route path="/worlds/:worldId/entities/:entityId" element={<EntityDetailPage />} />
          <Route
            path="/worlds/:worldId/entities/:entityId/edit"
            element={<EntityFormPage mode="edit" />}
          />
          {/* Kept for logged-in typos even though the sibling catch-all
              above wins the match today (see comment there) — this stays
              live/self-documenting if that ordering ever changes. */}
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  )
}
