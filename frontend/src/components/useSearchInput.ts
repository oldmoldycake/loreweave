import { useEffect, useState } from 'react'
import { useLocation, useNavigationType, useSearchParams } from 'react-router'

// Marks the addresses written here, so they are told apart from every other.
const TYPED = 'typed-search'

/** The text of a search box, which follows into `?q=` after a pause. `query`
 * is what the address says now, and what to search for. */
export function useSearchInput() {
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const navigationType = useNavigationType()
  const query = searchParams.get('q') ?? ''
  const [input, setInput] = useState(query)
  const [seen, setSeen] = useState({ key: location.key, path: location.pathname, query })

  // A new address goes into the box if someone else chose it: Back or Forward,
  // another world, or a link with another search. Our own can arrive after more
  // has been typed, and would take those letters away. This happens during
  // render, so that no effect runs with the old text at the new address.
  if (location.key !== seen.key) {
    setSeen({ key: location.key, path: location.pathname, query })
    const back = navigationType === 'POP'
    const own = !back && location.state === TYPED
    if (!own && (back || location.pathname !== seen.path || query !== seen.query)) setInput(query)
  }

  // Waiting for a pause keeps typing from searching on every letter.
  useEffect(() => {
    const path = window.location.pathname
    const handle = setTimeout(() => {
      // Someone who just followed a link is at its address already, but this
      // page may still be up. Writing to the URL now would bring them back.
      if (window.location.pathname !== path) return
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (input.trim()) next.set('q', input)
          else next.delete('q')
          return next
        },
        { replace: true, state: TYPED },
      )
    }, 250)
    return () => clearTimeout(handle)
  }, [input, location.pathname, setSearchParams])

  return { input, setInput, query }
}
