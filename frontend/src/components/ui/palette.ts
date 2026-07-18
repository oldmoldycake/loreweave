/** Curated natural-dye-adjacent hues for entity types. The ONLY sanctioned
 * hex literals outside GraphPage's jsdom fallbacks — everything else uses
 * tokens. Any sRGB value keeps Badge/Chip text ≥ WCAG AA (see Badge.tsx). */
export const TYPE_COLOR_PALETTE: readonly string[] = [
  '#3e5ba9', // indigo
  '#b4423a', // madder
  '#c9a227', // weld
  '#3f7d5a', // verdigris
  '#7a4fa3', // orchil
  '#b96a2e', // cutch
  '#2e8390', // woad teal
  '#a34f6e', // cochineal
  '#6b7f2e', // sap green
  '#5a5f8c', // logwood
  '#8c5a3a', // walnut
  '#4a8a70', // malachite
]

export function nextDefaultColor(existing: string[]): string {
  const used = new Set(existing.map((c) => c.toLowerCase()))
  return (
    TYPE_COLOR_PALETTE.find((c) => !used.has(c)) ??
    TYPE_COLOR_PALETTE[existing.length % TYPE_COLOR_PALETTE.length]
  )
}
