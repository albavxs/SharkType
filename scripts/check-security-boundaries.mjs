import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function text(relativePath) {
  return readFile(path.join(root, relativePath), 'utf8')
}

async function walk(relativeDir) {
  const absoluteDir = path.join(root, relativeDir)
  const entries = await readdir(absoluteDir, { withFileTypes: true })
  const files = []

  for (const entry of entries) {
    const relative = path.join(relativeDir, entry.name)
    if (entry.isDirectory()) {
      if (['node_modules', '.next', '.git'].includes(entry.name)) continue
      files.push(...await walk(relative))
    } else {
      files.push(relative)
    }
  }

  return files
}

const hardening = await text('supabase/migrations/202609130001_security_hardening.sql')
assert(
  hardening.includes('revoke insert, update, delete on public.user_progress from anon, authenticated;'),
  'user_progress client writes must remain revoked',
)
assert(
  hardening.includes('revoke insert, update, delete on public.user_language_progress from anon, authenticated;'),
  'user_language_progress client writes must remain revoked',
)
assert(
  hardening.includes('revoke insert, update, delete on public.typing_sessions from anon, authenticated;'),
  'typing_sessions client writes must remain revoked',
)
assert(
  hardening.includes('revoke all on public.profiles from anon, authenticated;'),
  'profiles must not regain broad client privileges',
)
assert(
  !hardening.includes('is_super_user\n) on public.profiles to authenticated'),
  'is_super_user must never be client writable',
)

const throttle = await text('supabase/migrations/202609130002_request_throttle.sql')
assert(throttle.includes('security definer'), 'shared throttle RPC must remain server-owned')
assert(
  throttle.includes('grant execute on function public.consume_request_throttle(text, integer, integer) to service_role;'),
  'shared throttle RPC must only be executable by service_role',
)

const privacyHardening = await text('supabase/migrations/202609130004_privacy_hardening.sql')
assert(
  privacyHardening.includes('alter table public.feed_likes enable row level security;'),
  'feed_likes must remain protected by RLS',
)
assert(
  privacyHardening.includes('with check (auth.uid() = user_id);'),
  'feed_likes inserts must be bound to the authenticated user',
)
assert(
  privacyHardening.includes('drop policy if exists "user_progress_public_read" on public.user_progress;'),
  'raw user_progress must not regain public-row visibility',
)
assert(
  privacyHardening.includes('using (auth.uid() = user_id);'),
  'raw user_progress must remain owner-scoped',
)
assert(
  privacyHardening.includes('revoke all on public.track_completions from anon, authenticated;'),
  'legacy track_completions must remain server-only',
)

const sensitiveServerModules = [
  'lib/supabase/admin.ts',
  'lib/server/asaas.ts',
  'lib/server/plus-rules.ts',
  'lib/server/access-control.ts',
  'lib/server/auth-profile.ts',
  'lib/server/premium-content.ts',
  'lib/server/profile-store.ts',
  'lib/server/rate-limit.ts',
  'lib/server/session-validation.ts',
]

for (const file of sensitiveServerModules) {
  const source = await text(file)
  assert(source.includes("import 'server-only'"), `${file} must stay server-only`)
}

const asaasFacade = await text('lib/server/asaas.ts')
assert(
  asaasFacade.includes("@albavxs/sharktype-premium/billing"),
  'Asaas commercial runtime must remain delegated to the private package',
)
assert(
  !asaasFacade.includes('api.asaas.com') && !asaasFacade.includes('api-sandbox.asaas.com'),
  'public Asaas facade must not contain provider implementation details',
)

const webhookRoute = await text('app/api/billing/asaas/webhook/route.ts')
assert(
  webhookRoute.includes("@albavxs/sharktype-premium/billing/webhook"),
  'Asaas webhook business rules must remain delegated to the private package',
)
assert(
  !webhookRoute.includes('upsertPlusEntitlement') && !webhookRoute.includes('processCheckoutEvent'),
  'public webhook route must stay a thin persistence/transport shell',
)

const sharedLimitedRoutes = [
  'app/api/auth/resend-code/route.ts',
  'app/api/billing/plus/checkout/route.ts',
  'app/api/billing/plus/pix-automatic/route.ts',
  'app/api/feed/manual/route.ts',
  'app/api/me/avatar/route.ts',
  'app/api/progress/import/route.ts',
  'app/api/progress/session/route.ts',
]

for (const file of sharedLimitedRoutes) {
  const source = await text(file)
  assert(source.includes('sharedRateLimit'), `${file} must use the shared rate limiter`)
}

const manualFeedRoute = await text('app/api/feed/manual/route.ts')
assert(
  manualFeedRoute.includes('createAdminClient'),
  'manual feed posts must be persisted through the server-authoritative client',
)
assert(
  manualFeedRoute.includes('requireSuperAdmin'),
  'manual feed posts must remain super-admin-only',
)

const installer = await text('scripts/install-premium-package.mjs')
assert(
  installer.includes('delete childEnv.GITHUB_PACKAGES_TOKEN'),
  'package token must not be forwarded to installer child processes',
)
assert(
  installer.includes('delete childEnv.NODE_AUTH_TOKEN'),
  'generic npm auth token must not be forwarded to installer child processes',
)

const importRoute = await text('app/api/progress/import/route.ts')
assert(
  importRoute.includes('ALLOW_LEGACY_PROGRESS_IMPORT'),
  'legacy progress import must remain explicitly gated',
)

const masteryRoute = await text('app/api/tracks/[track]/mastery/route.ts')
const accessCheckIndex = masteryRoute.indexOf('if (!access.isPlus)')
const payloadIndex = masteryRoute.indexOf('getTrackMasteryPayload(')
assert(accessCheckIndex >= 0, 'Mastery route must enforce Plus access')
assert(payloadIndex > accessCheckIndex, 'Mastery payload must only load after Plus authorization')

const sourceFiles = [
  ...await walk('app'),
  ...await walk('components'),
  ...await walk('lib'),
].filter((file) => /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(file))

for (const file of sourceFiles) {
  const source = await text(file)
  if (source.includes("'use client'") || source.includes('"use client"')) {
    assert(
      !source.includes('@albavxs/sharktype-premium'),
      `private premium package must not be imported by client code: ${file}`,
    )
    assert(
      !/process\.env(?:\.|\[['"])(?:SUPABASE_SERVICE_ROLE_KEY)(?:['"]\])?/.test(source),
      `service-role credential must not be accessed by client code: ${file}`,
    )
    assert(
      !/process\.env(?:\.|\[['"])(?:ASAAS_API_KEY|ASAAS_WEBHOOK_TOKEN)(?:['"]\])?/.test(source),
      `Asaas secrets must not be accessed by client code: ${file}`,
    )
  }
}

const plusFacade = await text('lib/server/plus-rules.ts')
assert(
  plusFacade.includes("@albavxs/sharktype-premium/plus"),
  'Plus business rules must remain delegated to the private package',
)

// Plus business rules live only in the private package, and who has special access (super
// admin, test plan) lives only in the database. This repo is public: these names must never
// be defined here again.
const privateRuleDefinitions = [
  // A definition with its own value; re-exports from the private module (`= plus.X`) are fine.
  /\b(?:const|let|var)\s+(?:PLUS_GRANTING_STATUSES|STREAK_FREEZES_PER_MONTH|ALWAYS_MASTERY_CONCEPTS|MAX_SAVED_SNIPPETS|PLUS_TEST_PLAN_USER_IDS|PLUS_TEST_PLAN|planStreakFreezes|isTrackMasteryEligible|entitlementGrantsPlus)\b(?:\s*:[^=]+)?\s*=(?!\s*(?:plus|billing)\.)/,
  /\bfunction\s+(?:planStreakFreezes|isTrackMasteryEligible|entitlementGrantsPlus|canUsePlusTestPlan)\b/,
]
const accountIdPattern = /\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i
const privateRuleFiles = [
  ...await walk('app'),
  ...await walk('components'),
  ...await walk('lib'),
  ...await walk('hooks'),
  ...await walk('scripts'),
].filter((file) => /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(file) && !file.endsWith('premium-plus-fallback.ts'))

for (const file of privateRuleFiles) {
  const source = await text(file)
  for (const pattern of privateRuleDefinitions) {
    assert(!pattern.test(source), `Plus business rules must live in the private package, not in ${file}`)
  }
  if (!file.startsWith('scripts')) {
    assert(!accountIdPattern.test(source), `account ids must not be hard-coded in the public repo: ${file}`)
  }
}

// Special access is decided only by rows in account_access_grants / reserved_usernames,
// which browsers can neither read nor write.
const accessGrants = await text('supabase/migrations/202612220001_account_access_grants.sql')
for (const table of ['account_access_grants', 'reserved_usernames']) {
  assert(
    accessGrants.includes(`revoke all on public.${table} from public, anon, authenticated;`),
    `${table} must never be reachable by browsers`,
  )
  assert(
    !new RegExp(`grant[^;]*on public\\.${table} to[^;]*(?:anon|authenticated)`, 'i').test(accessGrants),
    `${table} must not be granted to anon/authenticated`,
  )
  assert(
    !new RegExp(`create policy[^;]*on public\\.${table}`, 'i').test(accessGrants),
    `${table} must not get RLS policies that open it to clients`,
  )
}

for (const file of await walk('supabase/migrations')) {
  assert(!accountIdPattern.test(await text(file)), `account ids must not be hard-coded in migrations: ${file}`)
}

// Access must never hinge on who an account is by name, e-mail or the legacy profile flag.
const identityAccessPatterns = [
  [/(?<!typeof\s+[\w.]*)\busername\s*(?:===?|!==?)\s*['"`]/, 'compare a username with a literal'],
  [/\.eq\(\s*['"](?:username|email)['"]\s*,\s*['"`]/, 'query a fixed username or e-mail'],
  [/(?<!typeof\s+[\w.]*)\bemail\s*(?:===?|!==?)\s*['"`][^'"`]*@/, 'compare an e-mail with a literal'],
  [/\bis_super_user\b|\bisSuperUser\b/, 'read the deprecated is_super_user flag (use account_access_grants)'],
]
for (const file of privateRuleFiles.filter((name) => !name.startsWith('scripts'))) {
  const source = await text(file)
  for (const [pattern, description] of identityAccessPatterns) {
    assert(!pattern.test(source), `code must not ${description}: ${file}`)
  }
}

console.log('[check-security-boundaries] OK')
