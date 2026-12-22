import 'server-only'

// Installed during prebuild by scripts/install-premium-package.mjs.
// @ts-expect-error Private package is intentionally absent from the public lockfile.
import * as privateBillingModule from '@albavxs/sharktype-premium/billing'
import { hasAccountGrant } from './access-control'

export type AsaasEnvironment = 'sandbox' | 'production'
export type AsaasSubscriptionCycle = 'MONTHLY' | 'QUARTERLY' | 'SEMIANNUALLY' | 'YEARLY'
export type AsaasPixAutomaticFrequency = 'MONTHLY' | 'QUARTERLY' | 'SEMIANNUALLY' | 'ANNUALLY'
export type PlusPlanKey = 'monthly' | 'quarterly' | 'semiannual' | 'annual'

export interface PublicPlusPlan {
  key: PlusPlanKey
  cycle: AsaasSubscriptionCycle
  months: number
  price: number | null
  monthlyEquivalent: number | null
  configured: boolean
}

export interface CreateRecurringCheckoutInput {
  externalReference: string
  amount: number
  callbackBaseUrl: string
  itemName: string
  itemDescription: string
  cycle?: AsaasSubscriptionCycle
}

export interface UpsertAsaasCustomerInput {
  externalReference: string
  name: string
  cpfCnpj: string
  email?: string | null
}

export interface CreatePixAutomaticAuthorizationInput {
  customerId: string
  contractId: string
  amount: number
  cycle: AsaasSubscriptionCycle
  description?: string
}

export type AsaasPixAutomaticQrCode = {
  payload: string | null
  encodedImage: string | null
  expirationDate: string | null
  conciliationIdentifier: string | null
}

type PrivateBillingRuntime = {
  getAsaasConfig: () => {
    environment: AsaasEnvironment
    apiKey: string
    baseUrl: string
    sandbox: boolean
  }
  isPlusPlanKey: (value: unknown) => value is PlusPlanKey
  listPublicPlusPlans: () => PublicPlusPlan[]
  getPlusPlan: (key: PlusPlanKey) => {
    key: PlusPlanKey
    cycle: AsaasSubscriptionCycle
    months: number
    price: number
    itemName: string
    itemDescription: string
    amount: number
  }
  isCommercialCheckoutEnabled: () => boolean
  pixAutomaticFrequencyFromCycle: (cycle: AsaasSubscriptionCycle) => AsaasPixAutomaticFrequency
  createAsaasRecurringCheckout: (input: CreateRecurringCheckoutInput) => Promise<{
    id: string
    checkoutUrl: string
    sandbox: boolean
  }>
  upsertAsaasCustomer: (input: UpsertAsaasCustomerInput) => Promise<{
    id: string
    sandbox: boolean
  }>
  createAsaasPixAutomaticAuthorization: (input: CreatePixAutomaticAuthorizationInput) => Promise<{
    id: string
    status: string
    frequency: AsaasPixAutomaticFrequency
    qrCode: AsaasPixAutomaticQrCode
    sandbox: boolean
  }>
  getWebhookToken: () => string
  isPixAutomaticEnabled: () => boolean
  isPlusSalesEnabled: () => boolean
  PLUS_TEST_PLAN_KEY: string
  resolveCheckoutPlan: (input: {
    requested: unknown
    testPlanAllowed: boolean
    channel?: 'card' | 'pix_automatic'
  }) => CheckoutPlanResolution
  getPlusOffer: (input: { testPlanAllowed: boolean }) => PlusOffer
}

// A plan a checkout may buy: one of the real plans, or the private test plan.
export interface CheckoutPlan {
  key: string
  cycle: AsaasSubscriptionCycle
  months: number
  amount: number
  itemName: string
  itemDescription: string
}

export type CheckoutPlanResolution = { plan: CheckoutPlan } | { error: 'invalid' | 'salesPaused' | 'unavailable' }

export interface PlusOffer {
  plans: PublicPlusPlan[]
  checkoutEnabled: boolean
  salesEnabled: boolean
  pixAutomaticEnabled: boolean
  testPlan: { key: string; price: number } | null
}

const billing = privateBillingModule as unknown as PrivateBillingRuntime

export const getAsaasConfig = billing.getAsaasConfig
export const isPlusPlanKey = billing.isPlusPlanKey
export const listPublicPlusPlans = billing.listPublicPlusPlans
export const getPlusPlan = billing.getPlusPlan
export const isCommercialCheckoutEnabled = billing.isCommercialCheckoutEnabled
export const pixAutomaticFrequencyFromCycle = billing.pixAutomaticFrequencyFromCycle
export const createAsaasRecurringCheckout = billing.createAsaasRecurringCheckout
export const upsertAsaasCustomer = billing.upsertAsaasCustomer
export const createAsaasPixAutomaticAuthorization = billing.createAsaasPixAutomaticAuthorization
export const getWebhookToken = billing.getWebhookToken

// Sales pause, Pix Automático flag and the test plan are private rules. Who may buy the
// test plan is not in any code: it is the plus_test_plan row in account_access_grants.
export const isPixAutomaticEnabled = billing.isPixAutomaticEnabled
export const isPlusSalesEnabled = billing.isPlusSalesEnabled

export async function resolveCheckoutPlanForUser(input: {
  requested: unknown
  userId: string
  channel?: 'card' | 'pix_automatic'
}): Promise<CheckoutPlanResolution> {
  const channel = input.channel ?? 'card'
  const wantsTestPlan = input.requested === billing.PLUS_TEST_PLAN_KEY
  const testPlanAllowed = wantsTestPlan && channel === 'card'
    ? await hasAccountGrant(input.userId, 'plus_test_plan')
    : false

  if (wantsTestPlan && !testPlanAllowed) return { error: 'invalid' }
  return billing.resolveCheckoutPlan({ requested: input.requested, testPlanAllowed, channel })
}

export async function getPlusOfferForUser(userId: string | null | undefined): Promise<PlusOffer> {
  const testPlanAllowed = await hasAccountGrant(userId, 'plus_test_plan')
  return billing.getPlusOffer({ testPlanAllowed })
}

export function getPlusPrice(): number {
  return getPlusPlan('monthly').amount
}
