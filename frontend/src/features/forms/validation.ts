/** Small shared helpers for the inline-validation pattern used across the
 * form surfaces that submit via `<form noValidate>` and validate in the
 * submit handler instead of relying on native HTML5 constraint validation
 * (which pops a native browser bubble). Each form still owns its own field
 * list, refs and focus wiring — this module only centralizes the message
 * wording so it stays byte-consistent everywhere. */

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** `"${label} is required."` when blank; whitespace-only counts as blank. */
export function requiredError(label: string, value: string): string | null {
  return value.trim() ? null : `${label} is required.`
}

/** Required check first, then a basic shape check ("a@b.c"). */
export function emailError(label: string, value: string): string | null {
  const missing = requiredError(label, value)
  if (missing) return missing
  return EMAIL_SHAPE.test(value.trim()) ? null : 'Enter a valid email address.'
}

export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_HINT = `At least ${PASSWORD_MIN_LENGTH} characters.`

/** Required check, then a minimum-length check. The too-short message is
 * byte-identical to `PASSWORD_HINT` (the static copy shown under the
 * password label before any error) so the error reads as a continuation
 * of the hint, not a new message. */
export function passwordError(value: string): string | null {
  if (!value) return 'Password is required.'
  return value.length >= PASSWORD_MIN_LENGTH ? null : PASSWORD_HINT
}
