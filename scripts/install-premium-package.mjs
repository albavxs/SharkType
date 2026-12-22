import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseEnv } from 'node:util'

function loadLocalPremiumToken() {
  if (process.env.GITHUB_PACKAGES_TOKEN?.trim()) return

  for (const filename of ['.env.local', '.env']) {
    const envPath = path.join(process.cwd(), filename)
    if (!existsSync(envPath)) continue

    try {
      const parsed = parseEnv(readFileSync(envPath, 'utf8'))
      const localToken = parsed.GITHUB_PACKAGES_TOKEN?.trim()
      if (localToken) {
        process.env.GITHUB_PACKAGES_TOKEN = localToken
        console.info(`[private-runtime] loaded package token from ${filename}`)
        return
      }
    } catch (error) {
      console.warn(
        `[private-runtime] could not read ${filename}:`,
        error instanceof Error ? error.message : error,
      )
    }
  }
}

function buildChildEnv() {
  const childEnv = { ...process.env }
  delete childEnv.GITHUB_PACKAGES_TOKEN
  delete childEnv.NODE_AUTH_TOKEN
  return childEnv
}

loadLocalPremiumToken()

const token = process.env.GITHUB_PACKAGES_TOKEN?.trim()
const packageName = '@albavxs/sharktype-premium@0.5.0'
const requirePrivateRuntime = process.env.SHARKTYPE_REQUIRE_PREMIUM_PACKAGE === 'true'
  || Boolean(process.env.VERCEL)

if (!token) {
  const message = '[private-runtime] GITHUB_PACKAGES_TOKEN not configured.'
  if (requirePrivateRuntime) {
    console.error(`${message} Private runtime package is required for this hosted build.`)
    process.exit(1)
  }

  console.info(`${message} Skipping private package install for this local/non-hosted build.`)
  process.exit(0)
}

const tempDir = mkdtempSync(path.join(tmpdir(), 'sharktype-npm-'))
const userConfigPath = path.join(tempDir, '.npmrc')
const childEnv = buildChildEnv()

writeFileSync(
  userConfigPath,
  [
    '@albavxs:registry=https://npm.pkg.github.com',
    `//npm.pkg.github.com/:_authToken=${token}`,
    'always-auth=true',
    'package-lock=false',
    '',
  ].join('\n'),
  { mode: 0o600 }
)

try {
  execFileSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    [
      'install',
      '--no-save',
      '--package-lock=false',
      '--ignore-scripts',
      '--include=dev',
      packageName,
    ],
    {
      stdio: 'inherit',
      env: {
        ...childEnv,
        npm_config_userconfig: userConfigPath,
      },
    }
  )

  const verifyScript = [
    "Promise.all([import('@albavxs/sharktype-premium'), import('@albavxs/sharktype-premium/billing'), import('@albavxs/sharktype-premium/billing/webhook'), import('@albavxs/sharktype-premium/plus')]).then(async ([content, billing, webhook, plus]) => {",
    "  if (typeof content.getPremiumSnippets !== 'function') throw new Error('getPremiumSnippets export is missing')",
    "  if (typeof billing.getPlusPlan !== 'function') throw new Error('private billing export is missing')",
    "  if (typeof webhook.processAsaasWebhookEvent !== 'function') throw new Error('private webhook export is missing')",
    "  if (typeof billing.getPlusOffer !== 'function' || typeof billing.resolveCheckoutPlan !== 'function') throw new Error('private billing offer export is missing')",
    "  if (typeof plus.entitlementGrantsPlus !== 'function' || typeof plus.deriveStreakWithFreezes !== 'function') throw new Error('private Plus rules export is missing')",
    "  const expectations = { react: 6, git: 14 }",
    "  for (const [languageId, expected] of Object.entries(expectations)) {",
    "    const snippets = await content.getPremiumSnippets(languageId)",
    "    if (!Array.isArray(snippets)) throw new Error(`${languageId} premium payload is not an array`)",
    "    if (snippets.length !== expected) throw new Error(`${languageId} premium payload has ${snippets.length} snippets; expected ${expected}`)",
    "  }",
    "  console.info('[private-runtime] content, billing, webhook and Plus rules exports verified')",
    "}).catch((error) => { console.error('[private-runtime] package verification failed:', error); process.exit(2) })",
  ].join('\n')

  execFileSync(
    process.platform === 'win32' ? 'node.exe' : 'node',
    ['-e', verifyScript],
    { stdio: 'inherit', env: childEnv },
  )

  console.info(`[private-runtime] installed and verified ${packageName}`)
} catch (error) {
  console.error(`[private-runtime] failed to install or verify ${packageName}`)
  throw error
} finally {
  rmSync(tempDir, { recursive: true, force: true })
}
