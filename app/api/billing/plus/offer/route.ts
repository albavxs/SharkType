import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getPlusOffer } from '@/lib/server/asaas'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  return NextResponse.json(getPlusOffer(user?.id), { headers: { 'Cache-Control': 'no-store' } })
}
