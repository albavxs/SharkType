// Praticar com o proprio codigo. Regras compartilhadas entre a tela e o
// servidor; o servidor sempre valida de novo antes de salvar.

export const CUSTOM_SNIPPET_PREFIX = 'custom:'
export const CUSTOM_PASTE_SNIPPET_ID = `${CUSTOM_SNIPPET_PREFIX}paste`
export const MAX_CUSTOM_SNIPPET_BYTES = 5 * 1024
export const MAX_SAVED_SNIPPETS = 50
export const MAX_CUSTOM_SNIPPET_NAME_LENGTH = 60

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface CustomSnippet {
  id: string
  name: string
  languageId: string
  code: string
  createdAt: string
  updatedAt: string
}

export type CustomSnippetError =
  | 'empty'
  | 'tooLarge'
  | 'secret'
  | 'nameRequired'
  | 'nameTooLong'

export function isCustomSnippetId(snippetId: string): boolean {
  return snippetId.startsWith(CUSTOM_SNIPPET_PREFIX)
}

/** IDs aceitos numa sessao: o trecho colado sem salvar ou um trecho salvo. */
export function isValidCustomSnippetId(snippetId: string): boolean {
  if (snippetId === CUSTOM_PASTE_SNIPPET_ID) return true
  if (!snippetId.startsWith(CUSTOM_SNIPPET_PREFIX)) return false
  return UUID_PATTERN.test(snippetId.slice(CUSTOM_SNIPPET_PREFIX.length))
}

export function toCustomSnippetSessionId(savedSnippetId: string | null): string {
  return savedSnippetId ? `${CUSTOM_SNIPPET_PREFIX}${savedSnippetId}` : CUSTOM_PASTE_SNIPPET_ID
}

/** Normaliza quebras de linha e tabs para o texto ficar digitavel. */
export function normalizeCustomCode(code: string): string {
  return code
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .join('\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '')
}

export function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

const SECRET_PATTERNS: RegExp[] = [
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key
  /\bASIA[0-9A-Z]{16}\b/, // AWS temporary key
  /\b[sr]k_live_[0-9A-Za-z]{10,}\b/, // Stripe live keys
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bgh[pousr]_[0-9A-Za-z]{30,}\b/, // GitHub tokens
  /\bgithub_pat_[0-9A-Za-z_]{40,}\b/,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/, // Slack tokens
  /\bAIza[0-9A-Za-z_-]{35}\b/, // Google API key
  /\bsk-(?:ant-|proj-)?[0-9A-Za-z_-]{32,}\b/, // OpenAI / Anthropic style keys
  /\$aact_[0-9A-Za-z_]{20,}/, // Asaas API key
]

export function containsLikelySecret(code: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(code))
}

/** Valida o codigo para praticar (colado) ou salvar. */
export function validateCustomCode(code: string): CustomSnippetError | null {
  const normalized = normalizeCustomCode(code)
  if (normalized.trim().length === 0) return 'empty'
  if (getUtf8ByteLength(normalized) > MAX_CUSTOM_SNIPPET_BYTES) return 'tooLarge'
  if (containsLikelySecret(normalized)) return 'secret'
  return null
}

export function validateCustomSnippetName(name: string): CustomSnippetError | null {
  const trimmed = name.trim()
  if (trimmed.length === 0) return 'nameRequired'
  if (trimmed.length > MAX_CUSTOM_SNIPPET_NAME_LENGTH) return 'nameTooLong'
  return null
}
