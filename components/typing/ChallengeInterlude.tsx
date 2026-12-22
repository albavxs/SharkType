'use client'

import { useEffect, useRef } from 'react'
import { ArrowRightIcon, CheckIcon, RefreshIcon } from '@/components/icons'
import { formatTime } from '@/lib/utils'
import type { Locale } from '@/lib/i18n'

export interface ChallengeRunResult {
  wpm: number
  accuracy: number
  errors: number
  duration: number
}

interface ChallengeInterludeProps {
  title: string
  result: ChallengeRunResult
  nextLabel: string | null
  onNext: () => void
  onRepeat: () => void
  locale: Locale
}

// Shown in place of the code after a challenge ends. Enter advances, Tab repeats.
export default function ChallengeInterlude({ title, result, nextLabel, onNext, onRepeat, locale }: ChallengeInterludeProps) {
  const nextButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    nextButtonRef.current?.focus()
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key === 'Enter') {
        event.preventDefault()
        onNext()
      } else if (event.key === 'Tab' && !event.shiftKey) {
        event.preventDefault()
        onRepeat()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onNext, onRepeat])

  const pt = locale === 'pt'
  const stats = [
    { value: result.wpm, label: 'WPM' },
    { value: `${result.accuracy}%`, label: pt ? 'precisão' : 'accuracy' },
    { value: result.errors, label: pt ? 'erros' : 'errors' },
    { value: formatTime(result.duration), label: pt ? 'tempo' : 'time' },
  ]

  return (
    <section
      aria-live="polite"
      className="w-full max-w-3xl rounded-2xl px-5 py-6 sm:px-8 sm:py-8 motion-safe:animate-fade-in"
      style={{ backgroundColor: 'var(--sub-alt)' }}
    >
      <p className="flex items-center gap-2 text-sm font-medium" style={{ color: 'var(--main)' }}>
        <CheckIcon size={16} />
        {pt ? 'Desafio concluído' : 'Challenge complete'}
      </p>
      <h2 className="mt-1 text-lg font-semibold sm:text-xl" style={{ color: 'var(--text)' }}>{title}</h2>

      <dl className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="flex flex-col-reverse">
            <dt className="text-xs" style={{ color: 'var(--sub)' }}>{stat.label}</dt>
            <dd className="font-mono text-2xl font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{stat.value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          ref={nextButtonRef}
          type="button"
          onClick={onNext}
          className="flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-[filter,transform] duration-150 hover:brightness-110 active:scale-95"
          style={{ backgroundColor: 'var(--main)', color: 'var(--bg)' }}
        >
          {nextLabel
            ? (pt ? `Próximo: ${nextLabel}` : `Next: ${nextLabel}`)
            : (pt ? 'Ver resumo' : 'See summary')}
          <ArrowRightIcon size={14} />
          <kbd className="hidden rounded px-1.5 text-[10px] font-normal sm:inline" style={{ backgroundColor: 'color-mix(in srgb, var(--bg) 22%, transparent)' }}>Enter</kbd>
        </button>
        <button
          type="button"
          onClick={onRepeat}
          className="flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors duration-150"
          style={{ border: '1px solid color-mix(in srgb, var(--sub) 35%, transparent)', color: 'var(--text)' }}
        >
          <RefreshIcon size={14} />
          {pt ? 'Repetir' : 'Repeat'}
          <kbd className="hidden rounded px-1.5 text-[10px] sm:inline" style={{ backgroundColor: 'color-mix(in srgb, var(--sub) 18%, transparent)', color: 'var(--sub)' }}>Tab</kbd>
        </button>
      </div>
    </section>
  )
}
