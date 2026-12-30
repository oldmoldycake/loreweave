import type { ClipboardEvent, Ref } from 'react'

const inOneLine = (text: string) => text.replace(/\r\n?|\n/g, ' ')

/** Text without line breaks, in a field as tall as it needs. Enter leads on. */
export default function Lines({
  ref,
  label,
  placeholder = label,
  value,
  onChange,
  onEnter,
  maxLength,
  autoFocus,
  errorId,
  className,
}: {
  ref: Ref<HTMLTextAreaElement>
  label: string
  placeholder?: string
  value: string
  onChange: (value: string) => void
  onEnter: () => void
  maxLength: number
  autoFocus?: boolean
  /** The element that says what's wrong with it, if anything is. */
  errorId?: string
  className: string
}) {
  // As if typed, so that undo can take it back. Setting the value can't be undone.
  function paste(event: ClipboardEvent) {
    const text = event.clipboardData.getData('text/plain')
    if (/[\r\n]/.test(text) && document.execCommand?.('insertText', false, inOneLine(text)))
      event.preventDefault()
  }

  return (
    // The same text once more, unseen: it gives the field its height, also when
    // the page gets narrower or another font arrives.
    <div
      data-text={value || placeholder}
      className={`grid wrap-anywhere after:invisible after:col-start-1 after:row-start-1 after:whitespace-pre-wrap after:content-[attr(data-text)] ${className}`}
    >
      <textarea
        ref={ref}
        rows={1}
        aria-label={label}
        placeholder={placeholder}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        value={value}
        maxLength={maxLength}
        autoFocus={autoFocus}
        enterKeyHint="next"
        spellCheck
        // Clear of the bar when it gets the focus further down. And with room for
        // letters that reach out of a tight line, which would be cut off.
        className="col-start-1 row-start-1 -my-[0.2em] w-full min-w-0 scroll-mt-32 resize-none overflow-hidden py-[0.2em] outline-none placeholder:text-ink-faint"
        onPaste={paste}
        onChange={({ target }) => {
          const { value, selectionStart, selectionEnd } = target
          if (/\n/.test(value)) {
            target.value = inOneLine(value)
            target.setSelectionRange(selectionStart, selectionEnd)
          }
          onChange(target.value)
        }}
        onKeyDown={(event) => {
          // An input method takes Enter for itself; 229 is Safari's way to say so.
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229)
            return
          event.preventDefault()
          onEnter()
        }}
      />
    </div>
  )
}
