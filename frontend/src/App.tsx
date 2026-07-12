import { Route, Routes } from 'react-router'
import AppLayout from './AppLayout'
import LoginPage from './features/auth/LoginPage'
import RegisterPage from './features/auth/RegisterPage'
import RequireAuth from './features/auth/RequireAuth'
import EntityBrowserPage from './features/entities/EntityBrowserPage'
import EntityDetailPage from './features/entities/EntityDetailPage'
import EntityFormPage from './features/entities/EntityFormPage'
import GraphPage from './features/graph/GraphPage'
import JoinPage from './features/invitations/JoinPage'
import TypeManagerPage from './features/types/TypeManagerPage'
import WorldDashboardPage from './features/worlds/WorldDashboardPage'
import WorldListPage from './features/worlds/WorldListPage'
import WorldSettingsPage from './features/worlds/WorldSettingsPage'

export default function App() {
  return (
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
        <Route path="/worlds/:worldId/types" element={<TypeManagerPage />} />
        <Route path="/worlds/:worldId/entities" element={<EntityBrowserPage />} />
        <Route path="/worlds/:worldId/entities/new" element={<EntityFormPage mode="create" />} />
        <Route path="/worlds/:worldId/entities/:entityId" element={<EntityDetailPage />} />
        <Route
          path="/worlds/:worldId/entities/:entityId/edit"
          element={<EntityFormPage mode="edit" />}
        />
      </Route>
    </Routes>
  )
}
