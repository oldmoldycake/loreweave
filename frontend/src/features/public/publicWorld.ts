import { createContext, useContext } from 'react'
import type { PublicWorldOut } from '../../api/generated'

export const PublicWorldContext = createContext<PublicWorldOut | null>(null)

export function usePublicWorld(): PublicWorldOut {
  const world = useContext(PublicWorldContext)
  if (!world) throw new Error('usePublicWorld outside PublicLayout')
  return world
}
