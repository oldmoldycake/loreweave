import { IconDownload } from '@tabler/icons-react'
import { Card, SectionRule } from '../../components/ui'
import { buttonClasses } from '../../components/ui/Button'
import { worldExportUrl } from './urls'

/** Owner only, as the file has the hidden parts in it. A plain link, so that
 * the browser downloads it to disk and shows the progress itself. */
export default function ExportWorldSection({ worldId }: { worldId: string }) {
  return (
    <section className="space-y-3" aria-label="export world">
      <SectionRule>Export world</SectionRule>
      <Card className="space-y-3">
        <p className="text-sm text-ink-muted">
          Downloads this world as one file, with its images, maps and calendars. You can import it
          as a new world here or on another Loreweave server. Members aren't included, but hidden
          entities and dev notes are, so be careful who you give it to.
        </p>
        <a
          href={worldExportUrl(worldId)}
          download
          className={buttonClasses('secondary', 'md')}
        >
          <IconDownload size={16} aria-hidden />
          Export this world
        </a>
      </Card>
    </section>
  )
}
