// Base streak rules (free for everyone). Pure and import-free so both the browser and
// the server can use it. Plus streak freezes are applied on the server only, by the
// private package (see lib/server/plus-rules.ts).

export const STREAK_DAY_IN_MS = 24 * 60 * 60 * 1000
export const STREAK_EXPIRY_WINDOW_MS = 48 * 60 * 60 * 1000

export interface DerivedStreak {
  current: number
  lastPracticeDate: string
  lastActivityAt: string
  lastStreakAt: string
}

/**
 * Derives the streak from activity timestamps: activity less than a day after the previous
 * point replaces it, a gap of 48 h or more starts over, anything in between extends it.
 */
export function deriveStreakFromActivityTimestamps(timestamps: string[]): DerivedStreak {
  const sorted = timestamps
    .map((timestamp) => ({ timestamp, ms: typeof timestamp === 'string' && timestamp ? Date.parse(timestamp) : NaN }))
    .filter((entry) => Number.isFinite(entry.ms))
    .sort((a, b) => a.ms - b.ms)

  const chain: { timestamp: string; ms: number }[] = []
  for (const entry of sorted) {
    if (chain.length === 0) {
      chain.push(entry)
      continue
    }
    const delta = entry.ms - chain[chain.length - 1].ms
    if (delta < STREAK_DAY_IN_MS) {
      chain[chain.length - 1] = entry
      continue
    }
    if (delta >= STREAK_EXPIRY_WINDOW_MS) {
      chain.length = 0
      chain.push(entry)
      continue
    }
    chain.push(entry)
  }

  const last = chain[chain.length - 1]
  if (!last) return { current: 0, lastPracticeDate: '', lastActivityAt: '', lastStreakAt: '' }

  const current = Math.max(0, chain.length - 1)
  return {
    current,
    lastPracticeDate: last.timestamp.slice(0, 10),
    lastActivityAt: last.timestamp,
    lastStreakAt: current > 0 ? last.timestamp : '',
  }
}
