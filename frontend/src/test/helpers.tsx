import { createContext, type ReactElement, type ReactNode } from 'react'
import { expect } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider, useRouteError } from 'react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '../components/ui'

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

// The router is made once, so what a test renders, and renders again, reaches
// its only route from outside.
const Rendered = createContext<ReactNode>(null)

/** Also gives the router, for going back or looking at the address, and the
 * query client, for what is in its cache. */
export function renderWithProviders(ui: ReactElement, { route = '/' } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  // Errors that no component catches fail the test, instead of showing the
  // router's own error page.
  function Uncaught(): never {
    throw useRouteError()
  }
  const page = <Rendered.Consumer>{(children) => children}</Rendered.Consumer>
  const router = createMemoryRouter([{ path: '*', element: page, errorElement: <Uncaught /> }], {
    initialEntries: [route],
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Rendered value={children}>
          <RouterProvider router={router} />
        </Rendered>
      </ToastProvider>
    </QueryClientProvider>
  )
  return { ...render(ui, { wrapper }), router, queryClient }
}

/** Opens a confirm dialog and confirms it, which the stubbed server turns down
 * with `reason`: that has to show up in the dialog and not behind it, and be
 * gone once the dialog is closed, also when it's opened again. */
export async function expectRefusedInDialog(
  openDialog: () => unknown,
  confirmLabel: string,
  reason: string,
) {
  await openDialog()
  const dialog = await screen.findByRole('alertdialog')
  await userEvent.click(within(dialog).getByRole('button', { name: confirmLabel }))
  expect(await within(dialog).findByText(reason)).toBeInTheDocument()
  expect(screen.getAllByText(reason)).toHaveLength(1)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(screen.queryByText(reason)).toBeNull()
  await openDialog()
  await screen.findByRole('alertdialog')
  expect(screen.queryByText(reason)).toBeNull()
}
