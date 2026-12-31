import { useLayoutEffect } from 'react'

/** Opens a page at its top. What scrolls is AppLayout's `main`, which stays when
 * the page changes, and with it how far it was scrolled. */
export function useStartAtTop() {
  // Before the browser paints, so nobody sees the page jump.
  useLayoutEffect(() => {
    const main = document.querySelector('main')
    if (main) main.scrollTop = 0
  }, [])
}
