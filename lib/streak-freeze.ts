// Streak freezes (Plus): a covered day keeps the streak alive without adding
// to it. This module is pure and has no imports so the check script can load
// it directly; lib/gamification.ts delegates its streak derivation here.

export const STREAK_DAY_IN_MS = 24 * 60 * 60 * 1000
export const STREAK_EXPIRY_WINDOW_MS = 48 * 60 * 60 * 1000
export const STREAK_FREEZES_PER_MONTH = 2

export interface DerivedStreak {
  current: number
  lastPracticeDate: string
  lastActivityAt: string
  lastStreakAt: string
}

interface ChainEntry {
  timestamp: string
  ms: number
  frozen: boolean
}

function parseTimestamp(value: string | undefined): number | null {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value))
    ? Date.parse(value)
    : null
}

function getIsoDate(value: string): string {
  return value.slice(0, 10)
}

/** Mes (UTC, AAAA-MM) ao qual um congelamento pertence. */
export function getFreezeMonth(timestamp: string): string {
  return new Date(Date.parse(timestamp)).toISOString().slice(0, 7)
}

/**
 * Deriva a sequencia a partir das atividades reais e dos dias cobertos por
 * congelamento. Sem congelamentos, o resultado e identico ao calculo original.
 * Um dia congelado mantem a corrente, mas nao soma na sequencia.
 */
export function deriveStreakWithFreezes(
  activityTimestamps: string[],
  freezeTimestamps: string[] = []
): DerivedStreak {
  const entries: ChainEntry[] = [
    ...activityTimestamps.map((timestamp) => ({ timestamp, frozen: false })),
    ...freezeTimestamps.map((timestamp) => ({ timestamp, frozen: true })),
  ]
    .map((entry) => ({ ...entry, ms: parseTimestamp(entry.timestamp) }))
    .filter((entry): entry is ChainEntry => entry.ms !== null)
    .sort((a, b) => a.ms - b.ms)

  if (entries.length === 0) {
    return { current: 0, lastPracticeDate: '', lastActivityAt: '', lastStreakAt: '' }
  }

  const chain: ChainEntry[] = []

  for (const entry of entries) {
    if (chain.length === 0) {
      // Um congelamento sozinho nunca inicia uma sequencia.
      if (!entry.frozen) chain.push(entry)
      continue
    }

    const delta = entry.ms - chain[chain.length - 1].ms

    if (delta < STREAK_DAY_IN_MS) {
      // Atividade real no mesmo intervalo substitui o ponto anterior; um
      // congelamento nunca apaga uma atividade real.
      if (!entry.frozen || chain[chain.length - 1].frozen) chain[chain.length - 1] = entry
      continue
    }

    if (delta >= STREAK_EXPIRY_WINDOW_MS) {
      chain.length = 0
      if (!entry.frozen) chain.push(entry)
      continue
    }

    chain.push(entry)
  }

  // Congelamentos no fim que nao tiveram atividade depois continuam valendo:
  // eles seguram a janela de 48 h ate a proxima sessao.
  const last = chain[chain.length - 1]
  if (!last) {
    return { current: 0, lastPracticeDate: '', lastActivityAt: '', lastStreakAt: '' }
  }

  const frozenCount = chain.filter((entry) => entry.frozen).length
  const current = Math.max(0, chain.length - 1 - frozenCount)
  const lastReal = [...chain].reverse().find((entry) => !entry.frozen) ?? last

  return {
    current,
    lastPracticeDate: getIsoDate(lastReal.timestamp),
    lastActivityAt: last.timestamp,
    lastStreakAt: current > 0 ? last.timestamp : '',
  }
}

export interface StreakFreezePlanInput {
  activityTimestamps: string[]
  freezeTimestamps: string[]
  nowIso: string
  monthlyLimit?: number
}

/**
 * Decide quais dias precisam ser congelados para a sequencia sobreviver ate
 * agora. Devolve os novos horarios cobertos, ou nada quando a sequencia esta
 * segura, quando nao ha sequencia para proteger, ou quando a cota do mes nao
 * cobre todo o intervalo (nunca gasta congelamento sem salvar a sequencia).
 */
export function planStreakFreezes(input: StreakFreezePlanInput): string[] {
  const limit = input.monthlyLimit ?? STREAK_FREEZES_PER_MONTH
  const nowMs = parseTimestamp(input.nowIso)
  if (nowMs === null || limit <= 0) return []

  const streak = deriveStreakWithFreezes(input.activityTimestamps, input.freezeTimestamps)
  if (streak.current <= 0) return []

  const lastMs = parseTimestamp(streak.lastActivityAt)
  if (lastMs === null) return []

  const gap = nowMs - lastMs
  if (gap < STREAK_EXPIRY_WINDOW_MS) return []

  const needed = Math.floor((gap - STREAK_EXPIRY_WINDOW_MS) / STREAK_DAY_IN_MS) + 1
  const usedByMonth = new Map<string, number>()
  for (const timestamp of input.freezeTimestamps) {
    if (parseTimestamp(timestamp) === null) continue
    const month = getFreezeMonth(timestamp)
    usedByMonth.set(month, (usedByMonth.get(month) ?? 0) + 1)
  }

  const planned: string[] = []
  for (let i = 1; i <= needed; i++) {
    const covered = new Date(lastMs + i * STREAK_DAY_IN_MS).toISOString()
    const month = getFreezeMonth(covered)
    const used = usedByMonth.get(month) ?? 0
    if (used >= limit) return []
    usedByMonth.set(month, used + 1)
    planned.push(covered)
  }

  return planned
}

/** Quantos congelamentos ja foram usados no mes de `nowIso`. */
export function countFreezesInMonth(freezeTimestamps: string[], nowIso: string): number {
  const month = getFreezeMonth(nowIso)
  return freezeTimestamps.filter(
    (timestamp) => parseTimestamp(timestamp) !== null && getFreezeMonth(timestamp) === month
  ).length
}
