import { buttonClasses, type ButtonVariant } from './Button'

export function FileInput({
  label,
  onFiles,
  accept,
  multiple = false,
  disabled = false,
  variant = 'ghost',
}: {
  label: string
  onFiles: (files: File[]) => void
  accept?: string
  multiple?: boolean
  disabled?: boolean
  variant?: ButtonVariant
}) {
  return (
    <label
      className={`${buttonClasses(variant, 'md')} cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary has-disabled:cursor-not-allowed has-disabled:opacity-50`}
    >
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
