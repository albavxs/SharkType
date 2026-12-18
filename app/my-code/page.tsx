'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getLanguageMetaById } from '@/data/metadata'
import { DEFAULT_LANGUAGE } from '@/lib/constants'
import { sanitizeSnippetForTyping } from '@/lib/utils'
import type { LanguageMeta, Snippet } from '@/lib/types'
import { useTypingEngine } from '@/hooks/useTypingEngine'
import { useLenientKeyboard } from '@/hooks/useLenientKeyboard'
import { useProgress } from '@/hooks/useProgress'
import { useAuth } from '@/hooks/useAuth'
import { useUserAccess } from '@/hooks/useUserAccess'
import { useLocale } from '@/hooks/useLocale'
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts'
import { SessionOutput, applySessionToProgress, getLevel } from '@/lib/gamification'
import {
  MAX_CUSTOM_SNIPPET_BYTES,
  MAX_CUSTOM_SNIPPET_NAME_LENGTH,
  getUtf8ByteLength,
  normalizeCustomCode,
  toCustomSnippetSessionId,
  validateCustomCode,
  validateCustomSnippetName,
  type CustomSnippet,
} from '@/lib/custom-snippets'
import { playComplete, playError, playKey, playSpace } from '@/lib/sounds'
import { t } from '@/lib/i18n'
import Toolbar from '@/components/typing/Toolbar'
import LanguageDropdown from '@/components/typing/LanguageDropdown'
import TypingArea from '@/components/typing/TypingArea'
import ResultScreen from '@/components/typing/ResultScreen'
import AchievementToast from '@/components/gamification/AchievementToast'
import { LockIcon, RefreshIcon, XIcon } from '@/components/icons'

interface LibraryState {
  locked: boolean
  count: number
  limit: number
  snippets: CustomSnippet[]
}

interface PracticeTarget {
  savedId: string | null
  name: string
  languageId: string
  code: string
}

type FinalStats = {
  wpm: number
  rawWpm: number
  accuracy: number
  errors: number
  duration: number
  wpmSamples: number[]
  rawWpmSamples: number[]
  accuracySamples: number[]
  errorSamples: number[]
}

const panelStyle = {
  backgroundColor: 'color-mix(in srgb, var(--sub-alt) 55%, var(--bg))',
  borderColor: 'color-mix(in srgb, var(--sub) 25%, transparent)',
}

const ERROR_KEYS: Record<string, string> = {
  empty: 'myCodeErrorEmpty',
  tooLarge: 'myCodeErrorTooLarge',
  secret: 'myCodeErrorSecret',
  nameRequired: 'myCodeErrorNameRequired',
  nameTooLong: 'myCodeErrorNameTooLong',
  invalidLanguage: 'myCodeErrorGeneric',
  limitReached: 'myCodeErrorLimit',
  plusRequired: 'myCodeSaveRequiresPlus',
}

export default function MyCodePage() {
  const { locale, toggleLocale } = useLocale()
  const { user } = useAuth()
  const { isPlus, isLoading: accessLoading } = useUserAccess()
  const { progress, recordSession } = useProgress()
  const { enabled: lenient } = useLenientKeyboard()

  const [languageId, setLanguageId] = useState(DEFAULT_LANGUAGE)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [library, setLibrary] = useState<LibraryState | null>(null)
  const [target, setTarget] = useState<PracticeTarget | null>(null)
  const [showResult, setShowResult] = useState(false)
  const [sessionResult, setSessionResult] = useState<SessionOutput | null>(null)
  const [finalStats, setFinalStats] = useState<FinalStats | null>(null)

  const language = getLanguageMetaById(languageId) ?? getLanguageMetaById(DEFAULT_LANGUAGE)!
  const targetLanguage = target ? getLanguageMetaById(target.languageId) ?? language : language
  const codeBytes = getUtf8ByteLength(normalizeCustomCode(code))

  const loadLibrary = useCallback(async () => {
    if (!user) {
      setLibrary(null)
      return
    }
    try {
      const response = await fetch('/api/me/snippets', { cache: 'no-store' })
      if (!response.ok) return
      setLibrary((await response.json()) as LibraryState)
    } catch {
      // A biblioteca e opcional; colar e praticar continua funcionando.
    }
  }, [user])

  useEffect(() => {
    if (accessLoading) return
    void loadLibrary()
  }, [accessLoading, isPlus, loadLibrary])

  const displayCode = useMemo(
    () => (target ? sanitizeSnippetForTyping(target.code, target.languageId) : ''),
    [target]
  )
  const handleFinish = useCallback(() => {
    setShowResult(true)
    playComplete()
  }, [])
  const engine = useTypingEngine(displayCode, handleFinish, { lenient })
  const { reset: resetEngine, handleKey: handleEngineKey } = engine

  const snippet: Snippet | null = useMemo(() => {
    if (!target) return null
    const label = target.name || t('myCodePastedName', locale)
    return {
      id: toCustomSnippetSessionId(target.savedId),
      code: target.code,
      concept: { pt: label, en: label },
      difficulty: 'easy',
    }
  }, [locale, target])

  useEffect(() => {
    if (!showResult || !snippet || !target || sessionResult) return
    let active = true

    void (async () => {
      await Promise.resolve()
      if (!active) return

      const elapsed = engine.state.startTime ? Math.floor((Date.now() - engine.state.startTime) / 1000) : 0
      const duration = Math.min(600, Math.max(1, elapsed))
      const stats: FinalStats = {
        wpm: engine.wpm,
        rawWpm: engine.rawWpm,
        accuracy: engine.accuracy,
        errors: engine.state.errors,
        duration,
        wpmSamples: [...engine.wpmSamples],
        rawWpmSamples: [...engine.rawWpmSamples],
        accuracySamples: [...engine.accuracySamples],
        errorSamples: [...engine.errorSamples],
      }
      const input = {
        languageId: target.languageId,
        snippetId: snippet.id,
        wpm: stats.wpm,
        rawWpm: stats.rawWpm,
        accuracy: stats.accuracy,
        errors: stats.errors,
        duration,
        difficulty: 'easy' as const,
        lenient,
        rankedMode: false,
      }

      setFinalStats(stats)
      setSessionResult(applySessionToProgress(progress, input).output)

      const output = await recordSession(input)
      if (active) setSessionResult(output)
    })()

    return () => {
      active = false
    }
  }, [engine.accuracy, engine.accuracySamples, engine.errorSamples, engine.rawWpm, engine.rawWpmSamples, engine.state.errors, engine.state.startTime, engine.wpm, engine.wpmSamples, lenient, progress, recordSession, sessionResult, showResult, snippet, target])

  const resetSession = useCallback(() => {
    resetEngine()
    setShowResult(false)
    setSessionResult(null)
    setFinalStats(null)
  }, [resetEngine])

  const startPractice = useCallback((next: PracticeTarget) => {
    setTarget(next)
    resetSession()
  }, [resetSession])

  const backToEditor = useCallback(() => {
    setTarget(null)
    resetSession()
  }, [resetSession])

  function handlePracticePasted() {
    const error = validateCustomCode(code)
    if (error) {
      setFormError(ERROR_KEYS[error])
      return
    }
    const normalized = normalizeCustomCode(code)
    if (sanitizeSnippetForTyping(normalized, languageId).trim().length === 0) {
      setFormError('myCodeErrorEmpty')
      return
    }
    setFormError(null)
    startPractice({ savedId: null, name: name.trim(), languageId, code: normalized })
  }

  async function handleSave() {
    const error = validateCustomSnippetName(name) ?? validateCustomCode(code)
    if (error) {
      setFormError(ERROR_KEYS[error])
      return
    }

    setIsSaving(true)
    setFormError(null)
    try {
      const response = await fetch('/api/me/snippets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, languageId, code }),
      })
      const payload = (await response.json()) as { snippet?: CustomSnippet; code?: string }
      if (!response.ok || !payload.snippet) {
        setFormError(ERROR_KEYS[payload.code ?? ''] ?? 'myCodeErrorGeneric')
        return
      }
      setName('')
      setCode('')
      await loadLibrary()
    } catch {
      setFormError('myCodeErrorGeneric')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDelete(snippetId: string) {
    if (!window.confirm(t('myCodeDeleteConfirm', locale))) return
    try {
      const response = await fetch(`/api/me/snippets/${encodeURIComponent(snippetId)}`, { method: 'DELETE' })
      if (response.ok) await loadLibrary()
    } catch {
      // Mantem a lista como esta; o usuario pode tentar de novo.
    }
  }

  const isPracticing = target !== null
  useKeyboardShortcuts(
    useMemo(() => ({ ShiftTab: () => resetSession(), Escape: backToEditor }), [backToEditor, resetSession]),
    isPracticing
  )

  const prevErrors = useRef(0)
  const wrappedHandleKey = useCallback((key: string) => {
    if (key === ' ' || key === 'Enter') playSpace()
    else playKey()
    handleEngineKey(key)
  }, [handleEngineKey])
  useEffect(() => {
    if (engine.state.errors > prevErrors.current) playError()
    prevErrors.current = engine.state.errors
  }, [engine.state.errors])

  const levelInfo = getLevel(progress.totalXP)
  const isTyping = engine.state.status === 'running'

  return (
    <main className="relative flex min-h-screen min-w-0 flex-1 flex-col" style={{ backgroundColor: 'var(--bg)' }}>
      <Toolbar language={language} difficulty="all" seconds={0} isTimerRunning={false}
        onLanguageChange={() => {}} onDifficultyChange={() => {}} onHelpClick={() => {}}
        showControls={false} showLanguage={false} showCommunityBanner={false}
        level={levelInfo.level} streak={progress.streak.current}
        locale={locale} onLocaleToggle={toggleLocale} isTyping={isTyping} />

      <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-1 flex-col px-4 pb-10 pt-4 sm:px-6">
        {isPracticing && snippet ? (
          showResult && sessionResult && finalStats ? (
            <div className="flex flex-1 flex-col items-center justify-center">
              <ResultScreen wpm={finalStats.wpm} accuracy={finalStats.accuracy} errors={finalStats.errors}
                duration={finalStats.duration} snippet={snippet} languageLabel={targetLanguage.label}
                languageId={targetLanguage.id} sessionMode="precision"
                wpmSamples={finalStats.wpmSamples} rawWpmSamples={finalStats.rawWpmSamples}
                accuracySamples={finalStats.accuracySamples} errorSamples={finalStats.errorSamples}
                xpEarned={sessionResult.xpEarned} rankedPointsEarned={0} newLevel={sessionResult.newLevel}
                leveledUp={sessionResult.leveledUp} levelPercent={sessionResult.levelPercent} streak={sessionResult.streak}
                onNext={backToEditor} onRestart={resetSession} locale={locale} />
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center min-w-0">
              <div className={`mb-4 flex w-full max-w-3xl items-center justify-between gap-3 transition-opacity ${isTyping ? 'opacity-0 pointer-events-none' : ''}`}>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium" style={{ color: 'var(--text)' }}>{snippet.concept[locale]}</p>
                  <p className="text-xs" style={{ color: 'var(--sub)' }}>
                    {targetLanguage.label} · {t('myCodeUnranked', locale)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button type="button" onClick={resetSession} aria-label={t('restart', locale)}
                    className="rounded-full p-2 transition-colors hover:bg-[var(--sub-alt)]" style={{ color: 'var(--sub)' }}>
                    <RefreshIcon size={15} />
                  </button>
                  <button type="button" onClick={backToEditor} aria-label={t('myCodeBackToEditor', locale)}
                    className="rounded-full p-2 transition-colors hover:bg-[var(--sub-alt)]" style={{ color: 'var(--sub)' }}>
                    <XIcon size={15} />
                  </button>
                </div>
              </div>
              <TypingArea key={snippet.id + target?.code.length} code={displayCode}
                charStatuses={engine.state.charStatuses} currentIndex={engine.state.currentIndex}
                onKey={wrappedHandleKey} disabled={showResult} languageId={targetLanguage.id}
                isTyping={isTyping} locale={locale} />
            </div>
          )
        ) : (
          <>
            <h1 className="mb-2 text-2xl font-bold font-[family-name:var(--font-geist-mono)] sm:text-3xl" style={{ color: 'var(--text)' }}>
              {t('myCodeTitle', locale)}
            </h1>
            <p className="mb-6 text-sm" style={{ color: 'var(--sub)' }}>{t('myCodeSubtitle', locale)}</p>

            <section className="mb-6 min-w-0 rounded-2xl border p-4 sm:p-6" style={panelStyle}>
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <LanguageDropdown selectedId={languageId} onSelect={(lang: LanguageMeta) => setLanguageId(lang.id)} locale={locale} />
                <input type="text" value={name} maxLength={MAX_CUSTOM_SNIPPET_NAME_LENGTH}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('myCodeNamePlaceholder', locale)} aria-label={t('myCodeNamePlaceholder', locale)}
                  className="min-w-0 flex-1 rounded-lg border bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-[var(--main)]"
                  style={{ borderColor: 'color-mix(in srgb, var(--sub) 35%, transparent)', color: 'var(--text)' }} />
              </div>

              <textarea value={code} onChange={(event) => setCode(event.target.value)} spellCheck={false}
                placeholder={t('myCodePlaceholder', locale)} aria-label={t('myCodePlaceholder', locale)}
                className="h-64 w-full resize-y rounded-lg border bg-transparent p-3 text-sm outline-none focus-visible:border-[var(--main)] font-[family-name:var(--font-geist-mono)]"
                style={{ borderColor: 'color-mix(in srgb, var(--sub) 35%, transparent)', color: 'var(--text)' }} />

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: 'var(--sub)' }}>
                <span>{t('myCodeSecretWarning', locale)}</span>
                <span className="tabular-nums" style={{ color: codeBytes > MAX_CUSTOM_SNIPPET_BYTES ? 'var(--error)' : 'var(--sub)' }}>
                  {(codeBytes / 1024).toFixed(1)} / {MAX_CUSTOM_SNIPPET_BYTES / 1024} KB
                </span>
              </div>

              {formError && (
                <p role="alert" className="mt-3 text-sm" style={{ color: 'var(--error)' }}>{t(formError, locale)}</p>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button type="button" onClick={handlePracticePasted}
                  className="rounded-xl px-4 py-2 text-sm font-medium transition-opacity hover:opacity-90"
                  style={{ backgroundColor: 'var(--main)', color: 'var(--bg)' }}>
                  {t('myCodePractice', locale)}
                </button>
                {isPlus ? (
                  <button type="button" onClick={() => void handleSave()} disabled={isSaving}
                    className="rounded-xl border px-4 py-2 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
                    style={{ borderColor: 'var(--main)', color: 'var(--main)' }}>
                    {isSaving ? t('loading', locale) : t('myCodeSave', locale)}
                  </button>
                ) : (
                  <Link href={user ? '/plus' : '/login'}
                    className="inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm transition-opacity hover:opacity-90"
                    style={{ borderColor: 'color-mix(in srgb, var(--sub) 35%, transparent)', color: 'var(--sub)' }}>
                    <LockIcon size={14} />
                    {t('myCodeSaveRequiresPlus', locale)}
                  </Link>
                )}
              </div>
            </section>

            <section className="min-w-0 rounded-2xl border p-4 sm:p-6" style={panelStyle}>
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-xs font-semibold uppercase tracking-[0.14em]" style={{ color: 'var(--sub)' }}>
                  {t('myCodeLibrary', locale)}
                </h2>
                {library && (
                  <span className="text-xs tabular-nums" style={{ color: 'var(--sub)' }}>
                    {library.count} / {library.limit}
                  </span>
                )}
              </div>

              {!library || (library.locked && library.count === 0) ? (
                <p className="text-sm" style={{ color: 'var(--sub)' }}>{t('myCodeLibraryUpsell', locale)}</p>
              ) : library.locked ? (
                <div className="flex flex-wrap items-center gap-3">
                  <LockIcon size={16} />
                  <p className="text-sm" style={{ color: 'var(--text)' }}>
                    {t('myCodeLibraryLocked', locale).replace('{count}', String(library.count))}
                  </p>
                  <Link href="/plus" className="text-sm font-medium" style={{ color: 'var(--main)' }}>
                    {t('myCodeLibraryLockedAction', locale)}
                  </Link>
                </div>
              ) : library.snippets.length === 0 ? (
                <p className="text-sm" style={{ color: 'var(--sub)' }}>{t('myCodeLibraryEmpty', locale)}</p>
              ) : (
                <ul className="space-y-1">
                  {library.snippets.map((item) => {
                    const itemLanguage = getLanguageMetaById(item.languageId)
                    return (
                      <li key={item.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg py-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" aria-hidden="true"
                            style={{ backgroundColor: itemLanguage?.color ?? 'var(--sub)' }} />
                          <span className="truncate text-sm font-medium" title={item.name} style={{ color: 'var(--text)' }}>{item.name}</span>
                          <span className="hidden shrink-0 text-xs sm:inline" style={{ color: 'var(--sub)' }}>{itemLanguage?.label ?? item.languageId}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button type="button"
                            onClick={() => startPractice({ savedId: item.id, name: item.name, languageId: item.languageId, code: item.code })}
                            className="rounded-lg px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90"
                            style={{ backgroundColor: 'color-mix(in srgb, var(--main) 15%, transparent)', color: 'var(--main)' }}>
                            {t('myCodePractice', locale)}
                          </button>
                          <button type="button" onClick={() => void handleDelete(item.id)}
                            aria-label={`${t('myCodeDelete', locale)}: ${item.name}`}
                            className="rounded-lg p-1.5 transition-colors hover:bg-[var(--sub-alt)]" style={{ color: 'var(--sub)' }}>
                            <XIcon size={14} />
                          </button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          </>
        )}
      </div>

      <AchievementToast newlyUnlocked={sessionResult?.newlyUnlocked ?? []} locale={locale} />
    </main>
  )
}
