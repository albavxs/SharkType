'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { RefreshIcon } from '@/components/icons'
import type { ChallengeRunResult } from '@/components/typing/ChallengeInterlude'
import { formatTime } from '@/lib/utils'
import type { Locale } from '@/lib/i18n'

interface MasteryPathSummaryProps {
  trackId: string
  trackName: string
  results: ChallengeRunResult[]
  total: number
  onRestart: () => void
  locale: Locale
}

function average(values: number[]) {
  return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : 0
}

export default function MasteryPathSummary({ trackId, trackName, results, total, onRestart, locale }: MasteryPathSummaryProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      onRestart()
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onRestart])

  const pt = locale === 'pt'
  const stats = [
    { value: `${results.length}/${total}`, label: pt ? 'desafios' : 'challenges' },
    { value: average(results.map((result) => result.wpm)), label: pt ? 'WPM médio' : 'average WPM' },
    { value: `${average(results.map((result) => result.accuracy))}%`, label: pt ? 'precisão média' : 'average accuracy' },
    { value: formatTime(results.reduce((sum, result) => sum + result.duration, 0)), label: pt ? 'tempo total' : 'total time' },
  ]

  return (
    <section
      aria-live="polite"
      className="w-full max-w-3xl rounded-2xl px-5 py-6 sm:px-8 sm:py-8 motion-safe:animate-fade-in"
      style={{ backgroundColor: 'var(--sub-alt)' }}
    >
      <p className="text-sm font-medium" style={{ color: 'var(--main)' }}>Mastery · {trackName}</p>
      <h2 className="mt-1 text-xl font-semibold sm:text-2xl" style={{ color: 'var(--text)' }}>
        {results.length >= total
          ? (pt ? 'Caminho concluído' : 'Path complete')
          : (pt ? 'Fim do caminho' : 'End of the path')}
      </h2>
      {results.length < total ? (
        <p className="mt-1 text-sm" style={{ color: 'var(--sub)' }}>
          {pt
            ? `Faltam ${total - results.length} desafios. Escolha um no caminho para continuar.`
            : `${total - results.length} challenges left. Pick one from the path to continue.`}
        </p>
      ) : null}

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
          type="button"
          onClick={onRestart}
          autoFocus
          className="flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-[filter,transform] duration-150 hover:brightness-110 active:scale-95"
          style={{ backgroundColor: 'var(--main)', color: 'var(--bg)' }}
        >
          <RefreshIcon size={14} />
          {pt ? 'Recomeçar caminho' : 'Restart path'}
          <kbd className="hidden rounded px-1.5 text-[10px] font-normal sm:inline" style={{ backgroundColor: 'color-mix(in srgb, var(--bg) 22%, transparent)' }}>Tab</kbd>
        </button>
        <Link
          href={`/tracks/${encodeURIComponent(trackId)}`}
          className="rounded-lg px-4 py-2 text-sm font-medium"
          style={{ border: '1px solid color-mix(in srgb, var(--sub) 35%, transparent)', color: 'var(--text)' }}
        >
          {pt ? 'Trilha base' : 'Base track'}
        </Link>
        <Link href="/tracks" className="px-2 py-2 text-sm" style={{ color: 'var(--sub)' }}>
          {pt ? 'Voltar às trilhas' : 'Back to tracks'}
        </Link>
      </div>
    </section>
  )
}
