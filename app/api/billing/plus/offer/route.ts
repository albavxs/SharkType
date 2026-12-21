import { NextResponse } from 'next/server'
import {
  isCommercialCheckoutEnabled,
  isPixAutomaticEnabled,
  isPlusSalesEnabled,
  listPublicPlusPlans,
  PLUS_TEST_PLAN,
} from '@/lib/server/asaas'

export async function GET() {
  return NextResponse.json(
    {
      plans: listPublicPlusPlans(),
      checkoutEnabled: isCommercialCheckoutEnabled(),
      salesEnabled: isPlusSalesEnabled(),
      pixAutomaticEnabled: isPixAutomaticEnabled(),
      // Shown only to super admins on /plus; the checkout route enforces that server-side.
      testPlan: { key: PLUS_TEST_PLAN.key, price: PLUS_TEST_PLAN.amount },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
