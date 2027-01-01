import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes, useParams } from 'react-router'
import AppLayout from './AppLayout'
import ErrorBoundary from './components/ErrorBoundary'
import NotFoundPage from './components/NotFoundPage'
import AccountPage from './features/account/AccountPage'
import ConfirmEmailPage from './features/account/ConfirmEmailPage'
import AdminPage from './features/admin/AdminPage'
import ForgotPasswordPage from './features/auth/ForgotPasswordPage'
import LoginPage from './features/auth/LoginPage'
import RegisterPage from './features/auth/RegisterPage'
import RequireAuth from './features/auth/RequireAuth'
import ResetPasswordPage from './features/auth/ResetPasswordPage'
import EntityBrowserPage from './features/entities/EntityBrowserPage'
import EntityDetailPage from './features/entities/EntityDetailPage'
import JoinPage from './features/invitations/JoinPage'
import PublicEntitiesPage from './features/public/PublicEntitiesPage'
import PublicEntityPage from './features/public/PublicEntityPage'
import PublicLayout from './features/public/PublicLayout'
import PublicNotFound from './features/public/PublicNotFound'
import TypeManagerPage from './features/types/TypeManagerPage'
import WorldListPage from './features/worlds/WorldListPage'
import WorldSettingsPage from './features/worlds/WorldSettingsPage'
import { SkeletonShell } from './components/ui'

// Route-split the two heavyweight bundles: the graph canvas (d3-force/d3-zoom)
// and the CodeMirror editor only load when their screens are visited.
// PublicGraphPage/PublicTimelinePage statically import GraphPage/TimelinePage
// (GraphPage-thin composition, not a fork) — lazy-loading them here too keeps
// the d3 bundle out of the main chunk for public visitors as well, and lets
// the private and public graph/timeline screens share the same async chunk.
// Maps shares its chunk the same way but via sub-component composition
// (MapCanvas/toCanvasPins/PinPopover/FindInMap) rather than page-wrapping —
// PublicMapsPage/PublicMapViewerPage are their own components, not thin
// wrappers around MapsPage/MapViewerPage, because the map pages have no
// `source` prop to inject a public data mode into (unlike GraphPage/
// TimelinePage).
const GraphPage = lazy(() => import('./features/graph/GraphPage'))
// The world home brings the code that weaves a world's cloth.
const WorldDashboardPage = lazy(() => import('./features/worlds/WorldDashboardPage'))
const WritingPage = lazy(() => import('./features/writing/WritingPage'))
const EntityHistoryPage = lazy(() => import('./features/entities/EntityHistoryPage'))
const EntityVersionPage = lazy(() => import('./features/entities/EntityVersionPage'))
const TimelinePage = lazy(() => import('./features/timeline/TimelinePage'))
const PublicGraphPage = lazy(() => import('./features/public/PublicGraphPage'))
const PublicTimelinePage = lazy(() => import('./features/public/PublicTimelinePage'))
const MapsPage = lazy(() => import('./features/maps/MapsPage'))
const MapViewerPage = lazy(() => import('./features/maps/MapViewerPage'))
const PublicMapsPage = lazy(() => import('./features/public/PublicMapsPage'))
const PublicMapViewerPage = lazy(() => import('./features/public/PublicMapViewerPage'))

// The tab bar's "Members" tab was renamed to "Settings" (same page, the
// canonical path stays /settings). Old bookmarks/links to /members still
// need to land somewhere — redirect to the same world's settings page
// rather than 404ing them.
function MembersRedirect() {
  const { worldId } = useParams()
  return <Navigate to={`/worlds/${worldId}/settings`} replace />
}

// Invitation links used to have their token in the path. Behind the '#' it's
// not sent to a server again.
function OldJoinLink() {
  const { token } = useParams()
  return <Navigate to={`/join#${token}`} replace />
}

// The map viewer holds per-map interaction state — a placed-but-unsaved draft
// pin, the current selection, the one-shot `?pin=` deep-link latch. `maps` and
// `maps/:mapId` are SIBLING routes, so a mapId change reuses the instance and
// that state leaks onto the next map: a draft placed on one map would be
// created on another, at coordinates normalized against a different aspect
// ratio. Keying by mapId gives each map a fresh instance.
//
// Safe because the breadcrumb trail is not component state — useMapTrail reads
// it from location.state, so it survives the remount.
function KeyedMapViewerPage() {
  const { mapId } = useParams()
  return <MapViewerPage key={mapId} />
}

function KeyedPublicMapViewerPage() {
  const { mapId } = useParams()
  return <PublicMapViewerPage key={mapId} />
}

// The tab bar's menu goes straight from one world to the next. With both cached,
// the title and cloth of the first would stay, and its cover until the second
// one's has loaded.
function KeyedWorldDashboardPage() {
  const { worldId } = useParams()
  return <WorldDashboardPage key={worldId} />
}

// By world only: the page stays when a new entity gets its address with the first
// save. It starts over by itself for another entity.
function KeyedWritingPage() {
  const { worldId } = useParams()
  return <WritingPage key={worldId} />
}

export default function App() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<SkeletonShell />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/confirm-email" element={<ConfirmEmailPage />} />
          <Route path="/join" element={<JoinPage />} />
          <Route path="/join/:token" element={<OldJoinLink />} />
          {/* No auth gate: mounts outside the authenticated layout so an
              `/api/auth/me` failure never redirects a public visitor to
              /login. World-not-found / not-published both 404 inside
              PublicLayout itself; the trailing `*` below 404s a typo'd
              sub-path (e.g. /p/aria/bogus-tab) the same way, still inside
              PublicLayout's chrome — it outranks the bare catch-all further
              down by path specificity, not by JSX order, so this holds
              regardless of where routes get reordered later. */}
          <Route path="/p/:worldSlug" element={<PublicLayout />}>
            <Route index element={<PublicEntitiesPage />} />
            <Route path="e/:entitySlug" element={<PublicEntityPage />} />
            <Route path="graph" element={<PublicGraphPage />} />
            <Route path="maps" element={<PublicMapsPage />} />
            <Route path="maps/:mapId" element={<KeyedPublicMapViewerPage />} />
            <Route path="timeline" element={<PublicTimelinePage />} />
            <Route path="*" element={<PublicNotFound />} />
          </Route>
          {/* Bare fallback for anything that isn't under /login, /p, or the
              authed tree's /worlds/:worldId subtree below (e.g. pure typos
              with no recognizable prefix). Also the guaranteed backstop for
              /p/* typos even if the nested one above were ever removed —
              but it never has to win that case in practice since the nested
              route out-scores it. */}
          <Route path="*" element={<NotFoundPage />} />
          <Route
            element={
              <RequireAuth>
                <AppLayout />
              </RequireAuth>
            }
          >
            <Route path="/" element={<WorldListPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/admin" element={<AdminPage />} />
            {/* Nested (not flat absolute paths) so a typo'd sub-path — e.g.
                /worlds/abc/bogus-tab — resolves to the trailing `*` here
                rather than the bare top-level one above: this branch has
                more matched segments, so it wins by specificity regardless
                of JSX order. That keeps it inside RequireAuth/AppLayout, so
                a logged-in typo gets the chrome'd 404 (the same auth gate
                that already applies to every real /worlds/:worldId path
                applies here too — an anonymous visitor still lands on
                /login, matching how any other /worlds/* URL behaves today).
                No element on this parent: React Router renders an implicit
                <Outlet/> for it. */}
            <Route path="/worlds/:worldId">
              <Route index element={<KeyedWorldDashboardPage />} />
              <Route path="settings" element={<WorldSettingsPage />} />
              <Route path="members" element={<MembersRedirect />} />
              <Route path="graph" element={<GraphPage />} />
              <Route path="timeline" element={<TimelinePage />} />
              <Route path="maps" element={<MapsPage />} />
              <Route path="maps/:mapId" element={<KeyedMapViewerPage />} />
              <Route path="types" element={<TypeManagerPage />} />
              <Route path="entities" element={<EntityBrowserPage />} />
              <Route path="entities/new" element={<KeyedWritingPage />} />
              <Route path="entities/:entityId" element={<EntityDetailPage />} />
              <Route path="entities/:entityId/edit" element={<KeyedWritingPage />} />
              <Route path="entities/:entityId/history" element={<EntityHistoryPage />} />
              <Route path="entities/:entityId/history/:number" element={<EntityVersionPage />} />
              {/* brand={false}: AppLayout's header already shows the
                  "Loreweave" wordmark, so the standalone brand block would
                  double it up here. */}
              <Route path="*" element={<NotFoundPage brand={false} inset />} />
            </Route>
          </Route>
        </Routes>
      </Suspense>
    </ErrorBoundary>
  )
}
