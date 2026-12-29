import { useEffect, useState } from 'react'
import { Button, Input, useToast } from './ui'

/** A link to pass on, with a button that copies it. */
export default function CopyLink({ url, label }: { url: string; label: string }) {
  const toast = useToast()
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])

  return (
    <div className="flex gap-2">
      <Input readOnly aria-label={label} value={url} onFocus={(e) => e.target.select()} />
      <Button
        type="button"
        className="shrink-0 whitespace-nowrap"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url)
            setCopied(true)
            toast.success('Link copied')
          } catch {
            // select-to-copy via the focused input remains available
          }
        }}
      >
        {copied ? 'Copied' : 'Copy link'}
      </Button>
    </div>
  )
}
