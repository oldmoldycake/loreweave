import { IconButton } from '../../components/ui'
import { IconZoomIn, IconZoomOut, IconMaximize, IconHome } from '@tabler/icons-react'

export function ZoomControls({
  onZoomIn,
  onZoomOut,
  onFit,
  onHome,
  homeLabel,
}: {
  onZoomIn(): void
  onZoomOut(): void
  onFit(): void
  onHome(): void
  homeLabel: string
}) {
  return (
    <div className="absolute bottom-4 right-4 z-10 flex flex-col gap-2">
      <IconButton label="Zoom in" icon={IconZoomIn} onClick={onZoomIn} />
      <IconButton label="Zoom out" icon={IconZoomOut} onClick={onZoomOut} />
      <IconButton label="Fit view" icon={IconMaximize} onClick={onFit} />
      <IconButton label={homeLabel} icon={IconHome} onClick={onHome} />
    </div>
  )
}
