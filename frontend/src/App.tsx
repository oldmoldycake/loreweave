import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router'
import AppLayout from './AppLayout'
import LoginPage from './features/auth/LoginPage'
import RegisterPage from './features/auth/RegisterPage'
import RequireAuth from './features/auth/RequireAuth'
import EntityBrowserPage from './features/entities/EntityBrowserPage'
import EntityDetailPage from './features/entities/EntityDetailPage'
import JoinPage from './features/invitations/JoinPage'
import TypeManagerPage from './features/types/TypeManagerPage'
import WorldDashboardPage from './features/worlds/WorldDashboardPage'
import WorldListPage from './features/worlds/WorldListPage'
import WorldSettingsPage from './features/worlds/WorldSettingsPage'

// Route-split the two heavyweight bundles: cytoscape (~314 kB) and the
// CodeMirror editor only load when their screens are visited.
const GraphPage = lazy(() => import('./features/graph/GraphPage'))
const EntityFormPage = lazy(() => import('./features/entities/EntityFormPage'))
const TimelinePage = lazy(() => import('./features/timeline/TimelinePage'))

export default function App() {
  return (
    <Suspense
      fallback={<p className="px-4 py-10 text-center text-sm text-ink-muted">Loading…</p>}
    >
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/join/:token" element={<JoinPage />} />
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
        </Route>
      </Routes>
    </Suspense>
  )
}
