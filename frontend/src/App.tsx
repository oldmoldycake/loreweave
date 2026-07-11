import { Route, Routes } from 'react-router'
import AppLayout from './AppLayout'
import LoginPage from './features/auth/LoginPage'
import RegisterPage from './features/auth/RegisterPage'
import RequireAuth from './features/auth/RequireAuth'
import WorldDashboardPage from './features/worlds/WorldDashboardPage'
import WorldListPage from './features/worlds/WorldListPage'

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route path="/" element={<WorldListPage />} />
        <Route path="/worlds/:worldId" element={<WorldDashboardPage />} />
      </Route>
    </Routes>
  )
}
