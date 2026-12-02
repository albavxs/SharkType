'use client'

import { useId, useState } from 'react'
import { CheckIcon, ChevronDownIcon } from '@/components/icons'
import { t, type Locale } from '@/lib/i18n'
import type { Difficulty, I18nString } from '@/lib/types'

export interface MasteryPathChallenge {
  id: string
  concept: I18nString
  difficulty: Difficulty
}

interface MasteryChallengePathProps {
  challenges: MasteryPathChallenge[]
  currentIndex: number
  completedIds: ReadonlySet<string>
  recommendedIndex: number | null
  onSelect: (index: number) => void
  locale: Locale
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

export default function MasteryChallengePath({
  challenges,
  currentIndex,
  completedIds,
  recommendedIndex,
  onSelect,
  locale,
}: MasteryChallengePathProps) {
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  const pt = locale === 'pt'
  const current = challenges[currentIndex]

  function handleSelect(index: number) {
    setExpanded(false)
    onSelect(index)
  }

  return (
    <nav aria-label={pt ? 'Caminho de desafios Mastery' : 'Mastery challenge path'} className="min-w-0">
      <button
        type="button"
        onClick={() => setExpanded((open) => !open)}
        aria-expanded={expanded}
        aria-controls={listId}
        className="flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left text-sm xl:hidden"
        style={{ backgroundColor: 'var(--sub-alt)', color: 'var(--text)' }}
      >
        <span className="min-w-0 truncate">
          <span style={{ color: 'var(--sub)' }}>
            {pt ? `Desafio ${currentIndex + 1} de ${challenges.length}` : `Challenge ${currentIndex + 1} of ${challenges.length}`}
          </span>
          {current ? <span className="font-medium"> · {current.concept[locale]}</span> : null}
        </span>
        <span className={`shrink-0 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`} style={{ color: 'var(--sub)' }}>
          <ChevronDownIcon size={16} />
        </span>
      </button>

      <h2 className="mb-2 hidden px-1 text-xs font-medium xl:block" style={{ color: 'var(--sub)' }}>
        {pt ? 'Caminho' : 'Path'}
      </h2>

      <ol
        id={listId}
        className={`${expanded ? 'mt-2 flex' : 'hidden'} max-h-[50vh] flex-col gap-1 overflow-y-auto rounded-xl p-1 xl:mt-0 xl:flex xl:max-h-[calc(100vh-14rem)] xl:rounded-none xl:p-0 xl:pr-1`}
        style={{ backgroundColor: expanded ? 'var(--sub-alt)' : undefined }}
      >
        {challenges.map((challenge, index) => {
          const isCurrent = index === currentIndex
          const isDone = completedIds.has(challenge.id)
          const isRecommended = !isCurrent && index === recommendedIndex
          const difficulty = capitalize(t(challenge.difficulty, locale))
          const state = isDone
            ? (pt ? 'concluído' : 'completed')
            : isCurrent
              ? (pt ? 'atual' : 'current')
              : isRecommended
                ? (pt ? 'próximo sugerido' : 'suggested next')
                : null

          return (
            <li key={challenge.id}>
              <button
                type="button"
                onClick={() => handleSelect(index)}
                aria-current={isCurrent ? 'step' : undefined}
                className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2"
                style={{
                  backgroundColor: isCurrent ? 'color-mix(in srgb, var(--main) 12%, var(--sub-alt))' : 'transparent',
                  color: 'var(--text)',
                }}
              >
                <span
                  aria-hidden="true"
                  className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] tabular-nums"
                  style={{
                    backgroundColor: isDone ? 'var(--main)' : 'transparent',
                    color: isDone ? 'var(--bg)' : isCurrent ? 'var(--main)' : 'var(--sub)',
                    border: isDone ? 'none' : `1px solid ${isCurrent || isRecommended ? 'var(--main)' : 'color-mix(in srgb, var(--sub) 45%, transparent)'}`,
                  }}
                >
                  {isDone ? <CheckIcon size={12} /> : index + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm leading-5" style={{ fontWeight: isCurrent ? 600 : 400 }}>
                    {challenge.concept[locale]}
                  </span>
                  <span className="block text-xs" style={{ color: 'var(--sub)' }}>
                    {difficulty}
                    {state ? <span style={{ color: isRecommended || isCurrent ? 'var(--main)' : 'var(--sub)' }}> · {state}</span> : null}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
