import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider } from 'react-router'
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/source-serif-4'
import '@fontsource-variable/jetbrains-mono'
import './index.css'
import './api/client'
import App from './App.tsx'
import { SomethingWentWrong } from './components/ErrorBoundary'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
})

// The routes are in App. Around them is a router that can hold a navigation
// back (see LeaveWarning), which <BrowserRouter> can't. It brings an error page
// of its own; App's ErrorBoundary comes first, and this takes that page's place.
const router = createBrowserRouter([
  { path: '*', element: <App />, errorElement: <SomethingWentWrong /> },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
