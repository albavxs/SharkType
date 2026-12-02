import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = (path) => readFileSync(resolve(root, path), 'utf8')
const transpiled = ts.transpileModule(source('lib/streak-freeze.ts'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText

const {
  deriveStreakWithFreezes,
  planStreakFreezes,
  countFreezesInMonth,
  getFreezeMonth,
  STREAK_FREEZES_PER_MONTH,
} = await import('data:text/javascript;base64,' + Buffer.from(transpiled).toString('base64'))

const DAY = 24 * 60 * 60 * 1000
const EXPIRY = 48 * 60 * 60 * 1000

// Copy of the streak derivation before freezes existed. Without freezes the
// new derivation must give exactly the same result.
function legacyDerive(timestamps) {
  const sorted = timestamps
    .map((timestamp) => ({ timestamp, ms: Date.parse(timestamp) }))
    .filter((entry) => Number.isFinite(entry.ms))
    .sort((a, b) => a.ms - b.ms)
  if (sorted.length === 0) return { current: 0, lastPracticeDate: '', lastActivityAt: '', lastStreakAt: '' }
  const chain = []
  for (const entry of sorted) {
    if (chain.length === 0) { chain.push(entry.timestamp); continue }
    const delta = entry.ms - Date.parse(chain[chain.length - 1])
    if (delta < DAY) { chain[chain.length - 1] = entry.timestamp; continue }
    if (delta >= EXPIRY) { chain.length = 0; chain.push(entry.timestamp); continue }
    chain.push(entry.timestamp)
  }
  const lastActivityAt = chain[chain.length - 1] ?? ''
  const current = Math.max(0, chain.length - 1)
  return {
    current,
    lastPracticeDate: lastActivityAt ? lastActivityAt.slice(0, 10) : '',
    lastActivityAt,
    lastStreakAt: current > 0 ? lastActivityAt : '',
  }
}

let seed = 42
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return seed / 2147483648
}
for (let run = 0; run < 500; run++) {
  let ms = Date.parse('2026-01-01T00:00:00.000Z')
  const timestamps = []
  const count = Math.floor(random() * 30)
  for (let i = 0; i < count; i++) {
    ms += Math.floor(random() * 3 * DAY)
    timestamps.push(new Date(ms).toISOString())
  }
  assert.deepEqual(deriveStreakWithFreezes(timestamps, []), legacyDerive(timestamps),
    'Without freezes the streak must match the original calculation.')
}

const iso = (value) => new Date(value).toISOString()

// Missed one day: Sun and Mon practiced, Tue missed, back on Wed.
const sun = '2026-03-01T20:00:00.000Z'
const mon = '2026-03-02T20:00:00.000Z'
const wedLogin = '2026-03-04T21:00:00.000Z'
assert.equal(deriveStreakWithFreezes([sun, mon]).current, 1)
const planned = planStreakFreezes({ activityTimestamps: [sun, mon], freezeTimestamps: [], nowIso: wedLogin })
assert.deepEqual(planned, ['2026-03-03T20:00:00.000Z'], 'One missed day needs exactly one freeze.')

const frozen = deriveStreakWithFreezes([sun, mon], planned)
assert.equal(frozen.current, 1, 'A frozen day keeps the streak without adding to it.')
assert.equal(frozen.lastPracticeDate, '2026-03-02', 'The last practice date stays the last real session.')
assert.ok(Date.parse(wedLogin) - Date.parse(frozen.lastActivityAt) < EXPIRY, 'The freeze must keep the 48 h window open.')
assert.deepEqual(
  planStreakFreezes({ activityTimestamps: [sun, mon], freezeTimestamps: planned, nowIso: wedLogin }),
  [],
  'Planning again after applying must be a no-op.',
)

const wedSession = '2026-03-04T21:05:00.000Z'
assert.equal(deriveStreakWithFreezes([sun, mon, wedSession], planned).current, 2,
  'Practicing after a frozen day continues the streak.')

// Two missed days need two freezes; three missed days exceed the monthly quota.
assert.equal(planStreakFreezes({ activityTimestamps: [sun, mon], freezeTimestamps: [], nowIso: '2026-03-05T21:00:00.000Z' }).length, 2)
assert.deepEqual(
  planStreakFreezes({ activityTimestamps: [sun, mon], freezeTimestamps: [], nowIso: '2026-03-06T21:00:00.000Z' }),
  [],
  'Never spend freezes when the quota cannot save the streak.',
)

// Within the window nothing is spent, including across a calendar day turn.
assert.deepEqual(planStreakFreezes({ activityTimestamps: [sun, mon], freezeTimestamps: [], nowIso: '2026-03-04T19:59:59.000Z' }), [])
assert.equal(deriveStreakWithFreezes(['2026-03-01T23:59:00.000Z', '2026-03-02T00:01:00.000Z']).current, 0,
  'Two sessions minutes apart across midnight are the same streak day.')

// No streak to protect.
assert.deepEqual(planStreakFreezes({ activityTimestamps: [mon], freezeTimestamps: [], nowIso: wedLogin }), [])
assert.deepEqual(planStreakFreezes({ activityTimestamps: [], freezeTimestamps: [], nowIso: wedLogin }), [])

// Monthly quota is per UTC month of the covered day.
const usedMarch = ['2026-03-10T10:00:00.000Z', '2026-03-12T10:00:00.000Z']
assert.equal(countFreezesInMonth(usedMarch, '2026-03-20T00:00:00.000Z'), STREAK_FREEZES_PER_MONTH)
assert.deepEqual(
  planStreakFreezes({
    activityTimestamps: ['2026-03-20T10:00:00.000Z', '2026-03-21T10:00:00.000Z'],
    freezeTimestamps: usedMarch,
    nowIso: '2026-03-23T11:00:00.000Z',
  }),
  [],
  'A month with both freezes used cannot freeze again.',
)
assert.deepEqual(
  planStreakFreezes({
    activityTimestamps: ['2026-03-30T10:00:00.000Z', '2026-03-31T10:00:00.000Z'],
    freezeTimestamps: usedMarch,
    nowIso: '2026-04-02T11:00:00.000Z',
  }),
  ['2026-04-01T10:00:00.000Z'],
  'A day covered in a new month uses the new month quota.',
)

// Offsets from other time zones resolve to the same instant and UTC month.
assert.equal(getFreezeMonth('2026-03-31T22:00:00-03:00'), '2026-04')
assert.deepEqual(
  planStreakFreezes({
    activityTimestamps: ['2026-03-01T17:00:00-03:00', '2026-03-02T17:00:00-03:00'],
    freezeTimestamps: [],
    nowIso: iso('2026-03-04T18:00:00-03:00'),
  }),
  ['2026-03-03T20:00:00.000Z'],
)

// A freeze never starts a streak and never replaces a real session.
assert.equal(deriveStreakWithFreezes([], ['2026-03-03T20:00:00.000Z']).current, 0)
assert.equal(deriveStreakWithFreezes([sun, mon], ['2026-03-02T21:00:00.000Z']).lastPracticeDate, '2026-03-02')

console.log('[check-streak-freezes] OK')
