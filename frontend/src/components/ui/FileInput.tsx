export function FileInput({
  label,
  onFiles,
  accept,
  multiple = false,
  disabled = false,
}: {
  label: string
  onFiles: (files: File[]) => void
  accept?: string
  multiple?: boolean
  disabled?: boolean
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded px-3.5 py-2 font-display text-sm font-medium text-ink-muted transition-colors hover:bg-ink/10 hover:text-ink focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary has-disabled:cursor-not-allowed has-disabled:opacity-50">
      {label}
      <input
        type="file"
        className="sr-only"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files))
          e.currentTarget.value = ''
        }}
      />
    </label>
  )
}
