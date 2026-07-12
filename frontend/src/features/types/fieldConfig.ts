export const FIELD_TYPES = [
  'text', 'markdown', 'number', 'boolean', 'date',
  'single_select', 'multi_select', 'reference',
] as const
export type FieldTypeName = (typeof FIELD_TYPES)[number]

/** Pure: assemble the config payload from the add-field form state. */
export function buildConfig(args: {
  fieldType: FieldTypeName
  options: string
  targetTypeId: string
  defaultRaw: string
}): Record<string, unknown> {
  const config: Record<string, unknown> = {}
  if (args.fieldType === 'single_select' || args.fieldType === 'multi_select') {
    config.options = args.options.split(',').map((o) => o.trim()).filter(Boolean)
  }
  if (args.fieldType === 'reference' && args.targetTypeId) {
    config.target_entity_type_id = args.targetTypeId
  }
  const raw = args.defaultRaw.trim()
  if (raw) {
    if (args.fieldType === 'number') config.default = Number(raw)
    else if (args.fieldType === 'boolean') config.default = raw === 'true'
    else if (args.fieldType === 'multi_select')
      config.default = raw.split(',').map((o) => o.trim()).filter(Boolean)
    else config.default = raw
  }
  return config
}
