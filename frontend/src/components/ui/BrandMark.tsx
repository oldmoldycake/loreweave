/** Wordmark + thread-rule accent shown above the card on bare, chrome-less
 * screens (404, crash fallback, invitation join) — the closest thing these
 * routes have to the app's usual header. Purely decorative: each page's own
 * heading (inside its Card) stays the page's only real heading. */
export function BrandMark() {
  return (
    <div className="mb-6 flex flex-col items-center gap-2">
      <p className="font-display text-xl font-semibold text-ink">Loreweave</p>
      <span aria-hidden className="thread-rule h-px w-16" />
    </div>
  )
}
