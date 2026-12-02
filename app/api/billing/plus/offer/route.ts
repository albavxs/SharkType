import { NextResponse } from 'next/server'
import { isCommercialCheckoutEnabled, isPixAutomaticEnabled, listPublicPlusPlans } from '@/lib/server/asaas'

export async function GET() {
  return NextResponse.json(
    {
      plans: listPublicPlusPlans(),
      checkoutEnabled: isCommercialCheckoutEnabled(),
      pixAutomaticEnabled: isPixAutomaticEnabled(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
