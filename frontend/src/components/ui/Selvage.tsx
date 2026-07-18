import type { ReactNode } from 'react'

/** The signature: a stitched (dashed) entity-type-colored left edge —
 * border-image over a repeating gradient, NOT a solid bar. `color` is the
 * DB-driven type color (a CSS var() expression is also fine). */
export function Selvage({
  color,
  className = '',
  children,
}: {
  color: string
  className?: string
  children: ReactNode
}) {
  return (
    <div
      className={`border-l-[3px] pl-3 ${className}`}
      style={{
        borderImageSource: `repeating-linear-gradient(to bottom, ${color} 0, ${color} 7px, transparent 7px, transparent 12px)`,
        borderImageSlice: 1,
      }}
    >
      {children}
    </div>
  )
}
