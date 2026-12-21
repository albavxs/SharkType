import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  canUsePlusTestPlan,
  isCommercialCheckoutEnabled,
  isPixAutomaticEnabled,
  isPlusSalesEnabled,
  listPublicPlusPlans,
  PLUS_TEST_PLAN,
} from '@/lib/server/asaas'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  return NextResponse.json(
    {
      plans: listPublicPlusPlans(),
      checkoutEnabled: isCommercialCheckoutEnabled(),
      salesEnabled: isPlusSalesEnabled(),
      pixAutomaticEnabled: isPixAutomaticEnabled(),
      // Only sent to the accounts allowed to buy it; the checkout route enforces it too.
      testPlan: canUsePlusTestPlan(user?.id) ? { key: PLUS_TEST_PLAN.key, price: PLUS_TEST_PLAN.amount } : null,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
