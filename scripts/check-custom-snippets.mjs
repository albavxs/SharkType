import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = (path) => readFileSync(resolve(root, path), 'utf8')
const transpiled = ts.transpileModule(source('lib/custom-snippets.ts'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText

const {
  isCustomSnippetId,
  isValidCustomSnippetId,
  toCustomSnippetSessionId,
  normalizeCustomCode,
  validateCustomCode,
  validateCustomSnippetName,
  containsLikelySecret,
  MAX_CUSTOM_SNIPPET_BYTES,
  MAX_SAVED_SNIPPETS,
} = await import('data:text/javascript;base64,' + Buffer.from(transpiled).toString('base64'))

assert.equal(MAX_SAVED_SNIPPETS, 50)
assert.equal(MAX_CUSTOM_SNIPPET_BYTES, 5120)

// Session ids
assert.ok(isCustomSnippetId('custom:paste'))
assert.ok(!isCustomSnippetId('js-easy-1'))
assert.ok(isValidCustomSnippetId('custom:paste'))
assert.ok(isValidCustomSnippetId('custom:3f2b8c1e-1d2a-4b3c-9d8e-0f1a2b3c4d5e'))
assert.ok(!isValidCustomSnippetId('custom:anything'))
assert.ok(!isValidCustomSnippetId('custom:'))
assert.equal(toCustomSnippetSessionId(null), 'custom:paste')

// Normalization and limits
assert.equal(normalizeCustomCode('\r\n\tconst a = 1;  \r\n'), '    const a = 1;')
assert.equal(validateCustomCode('   \n  '), 'empty')
assert.equal(validateCustomCode('a'.repeat(5120)), null)
assert.equal(validateCustomCode('a'.repeat(5121)), 'tooLarge')
assert.equal(validateCustomCode('ç'.repeat(2561)), 'tooLarge', 'The limit is in bytes, not characters.')
assert.equal(validateCustomSnippetName(' '), 'nameRequired')
assert.equal(validateCustomSnippetName('x'.repeat(61)), 'nameTooLong')

// Secrets block saving and practicing
const secrets = [
  'const key = "AKIAIOSFODNN7EXAMPLE"',
  'stripe("sk_live_51HabcdefghijKLMNOP")',
  '-----BEGIN RSA PRIVATE KEY-----\nabc',
  '-----BEGIN OPENSSH PRIVATE KEY-----',
  'token = "ghp_' + 'a'.repeat(36) + '"',
  'ASAAS_API_KEY=$aact_' + 'b'.repeat(30),
]
for (const code of secrets) {
  assert.ok(containsLikelySecret(code), `should detect: ${code.slice(0, 20)}`)
  assert.equal(validateCustomCode(code), 'secret')
}
assert.ok(!containsLikelySecret('const sk_test = process.env.STRIPE_KEY'))
assert.ok(!containsLikelySecret('function askLiveQuestion() {}'))

// Server boundaries
const sessionRoute = source('app/api/progress/session/route.ts')
assert.match(sessionRoute, /isCustom \? \{ \.\.\.payload, rankedMode: false \}/, 'Custom sessions must be forced out of Ranked.')
assert.match(sessionRoute, /isValidCustomSessionInput/, 'Custom sessions need their own validation.')

const gamification = source('lib/gamification.ts')
assert.match(gamification, /const rankedEligible = !isCustom && isRankedSession\(/, 'Custom sessions never earn Ranked points.')
assert.match(gamification, /if \(!isCustom\) \{\n\s+langProgress\.bestWPM/, 'Custom sessions never set WPM records.')

const progressStore = source('lib/server/progress-store.ts')
assert.match(progressStore, /if \(!isCustomSnippetId\(input\.snippetId\)\) \{\n\s+await recordFeedEvent/, 'Custom sessions stay out of the public feed.')

const snippetsRoute = source('app/api/me/snippets/route.ts')
const lockIndex = snippetsRoute.indexOf('if (!access.isPlus)')
const listIndex = snippetsRoute.indexOf('listUserSnippets(')
assert.ok(lockIndex >= 0 && listIndex > lockIndex, 'Snippet contents only load after the Plus check.')
assert.match(snippetsRoute, /sharedRateLimit/, 'Saving snippets must be rate limited.')

const migration = source('supabase/migrations/202612020002_user_snippets.sql')
assert.match(migration, /revoke all on public\.user_snippets from anon, authenticated;/)
assert.match(migration, /using \(auth\.uid\(\) = user_id\);/)
assert.match(migration, /octet_length\(code\) <= 5120/)

console.log('[check-custom-snippets] OK')
