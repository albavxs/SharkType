'use client'

import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import TypingArea from '@/components/typing/TypingArea'
import SnippetInfo from '@/components/typing/SnippetInfo'
import Toolbar from '@/components/typing/Toolbar'
import Footer from '@/components/typing/Footer'
import TrackBreadcrumb from '@/components/typing/TrackBreadcrumb'
import LanguageTabs from '@/components/typing/LanguageTabs'
import PracticeNavButtons from '@/components/typing/PracticeNavButtons'
import CapsLockWarning, { useCapsLock } from '@/components/typing/CapsLockWarning'
import ChallengeInterlude, { type ChallengeRunResult } from '@/components/typing/ChallengeInterlude'
import MasteryChallengePath from '@/components/plus/MasteryChallengePath'
import MasteryPathSummary from '@/components/plus/MasteryPathSummary'
import BrandLogo from '@/components/brand/BrandLogo'
import { getTrackById } from '@/data/tracks'
import { getLanguageMetaById } from '@/data/metadata'
import { getLevel } from '@/lib/gamification'
import { DEFAULT_THEME, applyTheme, getTheme, getThemePref } from '@/lib/themes'
import { playComplete, playError, playKey, playSpace } from '@/lib/sounds'
import { formatTime, sanitizeSnippetForTyping } from '@/lib/utils'
import { useTypingEngine } from '@/hooks/useTypingEngine'
import { useLenientKeyboard } from '@/hooks/useLenientKeyboard'
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts'
import { useLocale } from '@/hooks/useLocale'
import { useProgress } from '@/hooks/useProgress'
import { useIsMobile } from '@/hooks/useMediaQuery'
import type { LanguageMeta, Snippet } from '@/lib/types'

const ThemeSelector = dynamic(() => import('@/components/typing/ThemeSelector'))
const HelpModal = dynamic(() => import('@/components/typing/HelpModal'))

type MasteryPayload = {
  availableLanguages: LanguageMeta[]
  selectedLanguage: LanguageMeta | null
  snippets: Snippet[]
  error?: string
  code?: string
}

type MasteryLoadErrorKind = 'unauthorized' | 'notAvailable' | 'premiumUnavailable' | 'network' | 'server'

interface MasteryLoadError {
  kind: MasteryLoadErrorKind
  requestId: string | null
}

type MasteryView = 'typing' | 'interlude' | 'summary'

function getErrorCopy(kind: MasteryLoadErrorKind, pt: boolean): { title: string; body: string } {
  switch (kind) {
    case 'unauthorized':
      return {
        title: pt ? 'Entre para abrir o Mastery' : 'Sign in to open Mastery',
        body: pt ? 'Os desafios Mastery fazem parte do SharkType Plus e precisam de uma conta.' : 'Mastery challenges are part of SharkType Plus and need an account.',
      }
    case 'notAvailable':
      return {
        title: pt ? 'O Mastery desta trilha ainda não está pronto' : 'Mastery for this track is not ready yet',
        body: pt ? 'Enquanto isso, a trilha base continua disponível.' : 'The base track is still available in the meantime.',
      }
    case 'premiumUnavailable':
      return {
        title: pt ? 'Conteúdo Plus temporariamente indisponível' : 'Plus content is temporarily unavailable',
        body: pt
          ? 'Seu acesso Plus continua ativo. O servidor não entregou os desafios agora; tente de novo em instantes.'
          : 'Your Plus access remains active. The server did not deliver the challenges right now; try again shortly.',
      }
    case 'network':
      return {
        title: pt ? 'Sem conexão com o servidor' : 'Could not reach the server',
        body: pt ? 'Verifique sua internet e tente de novo.' : 'Check your connection and try again.',
      }
    default:
      return {
        title: pt ? 'Não foi possível carregar o Mastery' : 'Could not load Mastery',
        body: pt ? 'Tente de novo. Se continuar, avise a gente com o código abaixo.' : 'Try again. If it keeps happening, send us the code below.',
      }
  }
}

function classifyLoadError(status: number, code: string | undefined): MasteryLoadErrorKind {
  if (status === 401) return 'unauthorized'
  if (status === 404) return 'notAvailable'
  if (status === 503 && code === 'PREMIUM_CONTENT_UNAVAILABLE') return 'premiumUnavailable'
  return 'server'
}

export default function TrackMasteryPage() {
  const params = useParams<{ track: string }>()
  const router = useRouter()
  const { locale, toggleLocale } = useLocale()
  const { progress: userProgress } = useProgress()
  const { enabled: lenient } = useLenientKeyboard()
  const isMobile = useIsMobile()
  const capsLock = useCapsLock()
  const trackId = decodeURIComponent(params.track ?? '')
  const track = getTrackById(trackId)
  const fallbackLanguage = getLanguageMetaById('cpp')!
  const pt = locale === 'pt'

  const [payload, setPayload] = useState<MasteryPayload | null>(null)
  const [selectedLanguageId, setSelectedLanguageId] = useState<string | null>(null)
  const [currentIndex, setCurrentIndex] = useState(0)
  const [results, setResults] = useState<Record<string, ChallengeRunResult>>({})
  const [view, setView] = useState<MasteryView>('typing')
  const [finishStage, setFinishStage] = useState<'none' | 'waiting' | 'settled'>('none')
  const [loadError, setLoadError] = useState<MasteryLoadError | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadToken, setReloadToken] = useState(0)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [currentTheme, setCurrentTheme] = useState(DEFAULT_THEME)
  const [showThemeSelector, setShowThemeSelector] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [showChromeWhileTyping, setShowChromeWhileTyping] = useState(false)
  const finishedAtRef = useRef<number | null>(null)
  const prevErrorsRef = useRef(0)

  const snippets = useMemo(() => payload?.snippets ?? [], [payload?.snippets])
  const currentSnippet = snippets[currentIndex] ?? null
  const selectedLanguage = payload?.selectedLanguage ?? null
  const languageOptions = useMemo(() => payload?.availableLanguages ?? [], [payload?.availableLanguages])
  const displayCode = useMemo(
    () => sanitizeSnippetForTyping(currentSnippet?.code ?? '', selectedLanguage?.id ?? ''),
    [currentSnippet?.code, selectedLanguage?.id],
  )

  const handleFinish = useCallback(() => {
    finishedAtRef.current = Date.now()
    playComplete()
    setFinishStage('waiting')
  }, [])

  const engine = useTypingEngine(displayCode, handleFinish, { lenient })
  const { reset: resetEngine, handleKey: handleEngineKey } = engine
  const isTyping = engine.state.status === 'running'
  const isFocusMode = isTyping && !showChromeWhileTyping

  // Load challenges for the selected language. Authorization happens in the API route.
  useEffect(() => {
    let active = true

    void (async () => {
      setLoading(true)
      setLoadError(null)
      const query = selectedLanguageId ? `?languageId=${encodeURIComponent(selectedLanguageId)}` : ''

      try {
        const response = await fetch(`/api/tracks/${encodeURIComponent(trackId)}/mastery${query}`, { cache: 'no-store' })
        const requestId = response.headers.get('x-request-id')
        const data = (await response.json().catch(() => ({}))) as Partial<MasteryPayload>
        if (!active) return

        if (response.status === 403) {
          router.replace('/plus')
          return
        }

        if (!response.ok) {
          setPayload(null)
          setLoadError({ kind: classifyLoadError(response.status, data.code), requestId })
          return
        }

        setPayload({
          availableLanguages: data.availableLanguages ?? [],
          selectedLanguage: data.selectedLanguage ?? null,
          snippets: data.snippets ?? [],
        })
        setCurrentIndex(0)
        setResults({})
        setView('typing')
        setShowChromeWhileTyping(false)
        setElapsedSeconds(0)
        resetEngine()
      } catch {
        if (!active) return
        setPayload(null)
        setLoadError({ kind: 'network', requestId: null })
      } finally {
        if (active) setLoading(false)
      }
    })()

    return () => {
      active = false
    }
  }, [reloadToken, resetEngine, router, selectedLanguageId, trackId])

  // The engine publishes its final WPM and accuracy in the render after it finishes,
  // so wait one render before recording the run.
  useEffect(() => {
    if (finishStage === 'waiting' && engine.state.status === 'finished') {
      queueMicrotask(() => setFinishStage('settled'))
    }
  }, [engine.state.status, finishStage])

  useEffect(() => {
    if (finishStage !== 'settled' || !currentSnippet) return

    const startedAt = engine.state.startTime
    const finishedAt = finishedAtRef.current ?? Date.now()
    const result: ChallengeRunResult = {
      wpm: engine.wpm,
      accuracy: engine.accuracy,
      errors: engine.state.errors,
      duration: startedAt ? Math.max(1, Math.round((finishedAt - startedAt) / 1000)) : 0,
    }
    const snippetId = currentSnippet.id

    queueMicrotask(() => {
      setFinishStage('none')
      setResults((previous) => ({ ...previous, [snippetId]: result }))
      setElapsedSeconds(result.duration)
      setView('interlude')
    })
  }, [currentSnippet, engine.accuracy, engine.state.errors, engine.state.startTime, engine.wpm, finishStage])

  useEffect(() => {
    const themeName = getThemePref()
    if (themeName !== currentTheme) {
      queueMicrotask(() => setCurrentTheme(themeName))
    }
    applyTheme(getTheme(currentTheme))
  }, [currentTheme])

  useEffect(() => {
    if (engine.state.errors > prevErrorsRef.current) playError()
    prevErrorsRef.current = engine.state.errors
  }, [engine.state.errors])

  useEffect(() => {
    if (!isTyping || !engine.state.startTime) return
    const startTime = engine.state.startTime
    const updateElapsed = () => setElapsedSeconds(Math.floor((Date.now() - startTime) / 1000))
    updateElapsed()
    const intervalId = window.setInterval(updateElapsed, 1000)
    return () => window.clearInterval(intervalId)
  }, [engine.state.startTime, isTyping])

  useEffect(() => {
    if (!isTyping) queueMicrotask(() => setShowChromeWhileTyping(false))
  }, [isTyping])

  useEffect(() => {
    if (!isTyping) return

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setShowChromeWhileTyping((visible) => !visible)
    }

    window.addEventListener('keydown', handleEscape, true)
    return () => window.removeEventListener('keydown', handleEscape, true)
  }, [isTyping])

  const completedIds = useMemo(() => new Set(Object.keys(results)), [results])
  const completedCount = snippets.filter((snippet) => completedIds.has(snippet.id)).length
  const challengeTotal = snippets.length
  const masteryProgress = challengeTotal ? Math.round((completedCount / challengeTotal) * 100) : 0
  const levelInfo = getLevel(userProgress.totalXP)
  const trackName = track?.name[locale] ?? trackId

  // First unfinished challenge after the current one, wrapping around.
  const recommendedIndex = useMemo(() => {
    if (!snippets.length) return null
    for (let offset = 1; offset <= snippets.length; offset += 1) {
      const index = (currentIndex + offset) % snippets.length
      if (!completedIds.has(snippets[index].id)) return index
    }
    return null
  }, [completedIds, currentIndex, snippets])

  const selectChallenge = useCallback((index: number) => {
    if (!snippets[index]) return
    setCurrentIndex(index)
    setView('typing')
    setFinishStage('none')
    setShowChromeWhileTyping(false)
    setElapsedSeconds(0)
    resetEngine()
  }, [resetEngine, snippets])

  const handleRestart = useCallback(() => {
    setView('typing')
    setFinishStage('none')
    setShowChromeWhileTyping(false)
    setElapsedSeconds(0)
    resetEngine()
  }, [resetEngine])

  const handleAdvance = useCallback(() => {
    if (recommendedIndex === null) {
      setView('summary')
      return
    }
    selectChallenge(recommendedIndex)
  }, [recommendedIndex, selectChallenge])

  const handleRestartPath = useCallback(() => {
    setResults({})
    selectChallenge(0)
  }, [selectChallenge])

  function handlePrev() {
    if (currentIndex > 0) selectChallenge(currentIndex - 1)
  }

  function handleNext() {
    if (currentIndex < challengeTotal - 1) selectChallenge(currentIndex + 1)
  }

  function selectLanguage(languageId: string) {
    if (!languageId || languageId === (selectedLanguageId ?? selectedLanguage?.id)) return
    setSelectedLanguageId(languageId)
  }

  useKeyboardShortcuts(
    useMemo(() => ({ Tab: handleRestart, ShiftTab: handleRestart, Escape: () => setShowThemeSelector(false) }), [handleRestart]),
    view === 'typing' && Boolean(currentSnippet),
  )

  const wrappedHandleKey = useCallback((key: string) => {
    if (key === ' ' || key === 'Enter') playSpace()
    else playKey()
    handleEngineKey(key)
  }, [handleEngineKey])

  const errorCopy = loadError ? getErrorCopy(loadError.kind, pt) : null
  const nextChallenge = recommendedIndex !== null ? snippets[recommendedIndex] : null
  const currentResult = currentSnippet ? results[currentSnippet.id] : undefined
  const hasChallenges = Boolean(currentSnippet && selectedLanguage && payload)

  return (
    <main className="relative flex h-screen flex-col overflow-hidden" style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}>
      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
        <Toolbar
          language={selectedLanguage ?? fallbackLanguage}
          difficulty={currentSnippet?.difficulty ?? 'all'}
          seconds={0}
          isTimerRunning={false}
          onLanguageChange={() => {}}
          onDifficultyChange={() => {}}
          showControls={false}
          showLanguage={false}
          showCommunityBanner={false}
          onHelpClick={() => setShowHelp(true)}
          level={levelInfo.level}
          streak={userProgress.streak.current}
          locale={locale}
          onLocaleToggle={toggleLocale}
          isTyping={isFocusMode}
        />

        {isFocusMode ? (
          <button
            type="button"
            onClick={() => router.push('/home')}
            className="absolute left-3 top-3 z-30 cursor-pointer sm:hidden"
            aria-label="SharkType"
          >
            <BrandLogo size={30} textSizeClassName="text-lg" />
          </button>
        ) : null}

        {!isFocusMode ? (
          <>
            <TrackBreadcrumb
              trackName={`${trackName} · Mastery`}
              current={currentIndex + 1}
              total={challengeTotal}
              showProgress={false}
              locale={locale}
              isTyping={false}
            />

            {hasChallenges ? (
              <div className="px-3 pb-3 sm:px-6">
                <div className="mx-auto flex w-full max-w-7xl items-center gap-3">
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={challengeTotal}
                    aria-valuenow={completedCount}
                    aria-label={pt ? 'Desafios concluídos' : 'Challenges completed'}
                    className="h-1 flex-1 overflow-hidden rounded-full"
                    style={{ backgroundColor: 'var(--sub-alt)' }}
                  >
                    <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${masteryProgress}%`, backgroundColor: 'var(--main)' }} />
                  </div>
                  <span className="shrink-0 text-xs tabular-nums" style={{ color: 'var(--sub)' }}>
                    {pt ? `${completedCount} de ${challengeTotal} desafios` : `${completedCount} of ${challengeTotal} challenges`}
                  </span>
                </div>
              </div>
            ) : null}

            <LanguageTabs
              languages={languageOptions}
              selectedId={selectedLanguage?.id ?? null}
              onSelect={(language) => selectLanguage(language.id)}
              isTyping={false}
            />
          </>
        ) : null}

        <div className={`flex min-h-0 flex-1 flex-col overflow-y-auto px-3 sm:px-6 ${isFocusMode ? 'pb-3' : 'pb-4'}`}>
          {loading ? (
            <div className="flex flex-1 items-center justify-center text-sm" style={{ color: 'var(--sub)' }}>
              {pt ? 'Carregando Mastery...' : 'Loading Mastery...'}
            </div>
          ) : loadError && errorCopy ? (
            <div className="flex flex-1 items-center justify-center">
              <div role="alert" className="w-full max-w-lg rounded-2xl p-6 text-center" style={{ backgroundColor: 'var(--sub-alt)' }}>
                <h1 className="text-base font-semibold" style={{ color: 'var(--text)' }}>{errorCopy.title}</h1>
                <p className="mt-2 text-sm leading-relaxed" style={{ color: 'var(--sub)' }}>{errorCopy.body}</p>
                {loadError.requestId && loadError.kind === 'server' ? (
                  <p className="mt-3 break-all font-mono text-[10px]" style={{ color: 'var(--sub)' }}>{loadError.requestId}</p>
                ) : null}
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {loadError.kind === 'unauthorized' ? (
                    <Link href="/login" className="rounded-lg px-4 py-2 text-sm font-semibold" style={{ backgroundColor: 'var(--main)', color: 'var(--bg)' }}>
                      {pt ? 'Entrar' : 'Sign in'}
                    </Link>
                  ) : loadError.kind === 'notAvailable' ? (
                    <Link href={`/tracks/${encodeURIComponent(trackId)}`} className="rounded-lg px-4 py-2 text-sm font-semibold" style={{ backgroundColor: 'var(--main)', color: 'var(--bg)' }}>
                      {pt ? 'Abrir a trilha base' : 'Open the base track'}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setReloadToken((value) => value + 1)}
                      className="rounded-lg px-4 py-2 text-sm font-semibold"
                      style={{ backgroundColor: 'var(--main)', color: 'var(--bg)' }}
                    >
                      {pt ? 'Tentar de novo' : 'Try again'}
                    </button>
                  )}
                  <Link
                    href="/tracks"
                    className="rounded-lg px-4 py-2 text-sm font-medium"
                    style={{ border: '1px solid color-mix(in srgb, var(--sub) 35%, transparent)', color: 'var(--text)' }}
                  >
                    {pt ? 'Voltar às trilhas' : 'Back to tracks'}
                  </Link>
                </div>
              </div>
            </div>
          ) : hasChallenges && currentSnippet && selectedLanguage ? (
            <div className={`mx-auto min-h-0 w-full flex-1 ${isFocusMode ? 'flex max-w-6xl items-center justify-center' : 'grid max-w-7xl content-start gap-4 xl:grid-cols-[minmax(0,1fr)_280px] xl:content-center xl:gap-6'}`}>
              {!isFocusMode ? (
                <div className="min-w-0 xl:order-2">
                  <MasteryChallengePath
                    challenges={snippets}
                    currentIndex={currentIndex}
                    completedIds={completedIds}
                    recommendedIndex={recommendedIndex}
                    onSelect={selectChallenge}
                    locale={locale}
                  />
                </div>
              ) : null}

              <section className={`flex min-w-0 flex-col items-center ${isFocusMode ? 'w-full' : 'justify-center xl:order-1'}`}>
                {view === 'summary' ? (
                  <MasteryPathSummary
                    trackId={trackId}
                    trackName={trackName}
                    results={snippets.flatMap((snippet) => (results[snippet.id] ? [results[snippet.id]] : []))}
                    total={challengeTotal}
                    onRestart={handleRestartPath}
                    locale={locale}
                  />
                ) : view === 'interlude' && currentResult ? (
                  <ChallengeInterlude
                    title={currentSnippet.concept[locale]}
                    result={currentResult}
                    nextLabel={nextChallenge?.concept[locale] ?? null}
                    onNext={handleAdvance}
                    onRepeat={handleRestart}
                    locale={locale}
                  />
                ) : (
                  <>
                    {!isFocusMode ? (
                      <div className="mb-4 w-full max-w-3xl min-w-0 sm:mb-6">
                        <SnippetInfo
                          snippet={currentSnippet}
                          languageLabel={selectedLanguage.label}
                          languageColor={selectedLanguage.color}
                          current={currentIndex + 1}
                          total={challengeTotal}
                          locale={locale}
                        />
                      </div>
                    ) : null}

                    <CapsLockWarning visible={capsLock && !isMobile} isMobile={false} locale={locale} />

                    <TypingArea
                      key={`${selectedLanguage.id}:${currentSnippet.id}`}
                      code={displayCode}
                      charStatuses={engine.state.charStatuses}
                      currentIndex={engine.state.currentIndex}
                      onKey={wrappedHandleKey}
                      languageId={selectedLanguage.id}
                      isTyping={isTyping}
                      locale={locale}
                    />

                    <CapsLockWarning visible={capsLock && Boolean(isMobile)} isMobile locale={locale} />

                    <p
                      className={`mt-3 w-full max-w-3xl font-mono text-xs tabular-nums transition-opacity duration-300 ${isFocusMode ? 'opacity-60' : ''}`}
                      style={{ color: 'var(--sub)' }}
                    >
                      {formatTime(elapsedSeconds)} · {engine.wpm} WPM · {engine.accuracy}% · {engine.state.errors} {pt ? 'erros' : 'errors'}
                    </p>

                    {!isFocusMode ? (
                      <PracticeNavButtons
                        onPrev={handlePrev}
                        onRestart={handleRestart}
                        onNext={handleNext}
                        locale={locale}
                        isTyping={false}
                      />
                    ) : null}
                  </>
                )}
              </section>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm" style={{ color: 'var(--sub)' }}>
              <p>{pt ? 'Nenhum desafio Mastery nesta linguagem.' : 'No Mastery challenges in this language.'}</p>
              <Link href={`/tracks/${encodeURIComponent(trackId)}`} style={{ color: 'var(--main)' }}>
                {pt ? 'Abrir a trilha base' : 'Open the base track'}
              </Link>
            </div>
          )}
        </div>
      </div>

      <div className="relative z-10 shrink-0">
        <Footer onHelpClick={() => setShowHelp(true)} onThemeClick={() => setShowThemeSelector(true)} currentThemeName={currentTheme} isTyping={isTyping} locale={locale} />
      </div>

      {showThemeSelector ? (
        <ThemeSelector currentTheme={currentTheme} onSelect={setCurrentTheme} onClose={() => setShowThemeSelector(false)} />
      ) : null}
      {showHelp ? <HelpModal onClose={() => setShowHelp(false)} locale={locale} /> : null}
    </main>
  )
}
