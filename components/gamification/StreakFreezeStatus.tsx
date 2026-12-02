'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ShieldIcon } from '@/components/icons'
import { useAuth } from '@/hooks/useAuth'
import { t, type Locale } from '@/lib/i18n'

interface StreakFreezeStatusPayload {
  isPlus: boolean
  monthlyLimit: number
  usedThisMonth: number
  remaining: number
}

export default function StreakFreezeStatus({ locale }: { locale: Locale }) {
  const { user } = useAuth()
  const [status, setStatus] = useState<StreakFreezeStatusPayload | null>(null)

  useEffect(() => {
    if (!user) return
    let active = true

    void (async () => {
      try {
        const response = await fetch('/api/me/streak-freezes', { cache: 'no-store' })
        if (!response.ok) return
        const payload = (await response.json()) as { status?: StreakFreezeStatusPayload }
        if (active && payload.status) setStatus(payload.status)
      } catch {
        // Status is informative only; the freeze itself is applied on the server.
      }
    })()

    return () => {
      active = false
    }
  }, [user])

  if (!user || !status) return null

  if (!status.isPlus) {
    return (
      <Link href="/plus"
        className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition-opacity hover:opacity-80"
        style={{ color: 'var(--sub)', backgroundColor: 'color-mix(in srgb, var(--sub) 9%, transparent)' }}>
        <ShieldIcon size={16} />
        {t('streakFreezeUpsell', locale)}
      </Link>
    )
  }

  return (
    <div className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium"
      title={t('streakFreezeHint', locale)}
      style={{ color: 'var(--main)', backgroundColor: 'color-mix(in srgb, var(--main) 9%, transparent)' }}>
      <ShieldIcon size={16} />
      {t('streakFreezeRemaining', locale)
        .replace('{remaining}', String(status.remaining))
        .replace('{limit}', String(status.monthlyLimit))}
    </div>
  )
}
