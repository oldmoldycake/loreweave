import { createContext, useContext, useEffect } from 'react'

/** A leaf public page's desired document title/meta-description, or `null`
 * while it has none to contribute (not yet loaded, or intentionally
 * deferring to the world-level default). */
export type PublicHeadOverride = { title: string; description: string } | null

/** Sink for the current override, provided by `PublicLayout`. Defaults to a
 * no-op so `usePublicHeadOverride` is harmless if ever called outside a
 * `PublicLayout` tree (e.g. in an isolated unit test). */
export const PublicHeadContext = createContext<(override: PublicHeadOverride) => void>(() => {})

/** Registers `override` as the active document title/meta-description for
 * as long as this component is mounted with a non-null value, clearing it
 * (falling back to the world-level default) on unmount or whenever
 * `override` itself becomes null.
 *
 * `PublicLayout` is the SOLE owner of the actual `document.title`/meta-tag
 * mutation — its own single effect reacts to the override reported here
 * (see there). This hook only reports desired state through React state,
 * it never touches the DOM directly, so there's exactly one place in the
 * app that ever mutates document head state for the public site. That
 * matters because two independent effects each mutating document.title
 * (one here, one in the layout) would race: on a simultaneous mount with a
 * warm query cache (e.g. browser back/forward, both world and entity data
 * already cached), React fires a child's effect before its parent's, so the
 * parent's effect — running second — would always clobber the more
 * specific child title with its own world-level one. Funneling both through
 * one effect, driven by state, sidesteps that ordering entirely: the state
 * update from this hook and the layout's reaction to it are two distinct,
 * correctly-ordered render passes, not a race between two independent DOM
 * writers. */
export function usePublicHeadOverride(override: PublicHeadOverride): void {
  const setOverride = useContext(PublicHeadContext)
  useEffect(() => {
    setOverride(override)
    return () => setOverride(null)
    // Keyed on the primitive title/description, not the `override` object
    // itself — a fresh object with identical content shouldn't re-fire this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setOverride, override?.title, override?.description])
}
