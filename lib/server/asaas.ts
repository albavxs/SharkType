import 'server-only'

// Installed during prebuild by scripts/install-premium-package.mjs.
// @ts-expect-error Private package is intentionally absent from the public lockfile.
import * as privateBillingModule from '@albavxs/sharktype-premium/billing'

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

// Asaas only offers Pix Automático to PJ accounts whose CNPJ is at least 6 months old,
// so the flow stays off unless the account is eligible and this is set to "true".
export function isPixAutomaticEnabled(): boolean {
  return process.env.PLUS_PIX_AUTOMATIC_ENABLED?.trim().toLowerCase() === 'true'
}

// Sales of the real Plus plans stay paused until PLUS_SALES_ENABLED=true. Unset means paused,
// so a missing variable never opens sales by accident. The test plan below ignores this flag.
export function isPlusSalesEnabled(): boolean {
  return process.env.PLUS_SALES_ENABLED?.trim().toLowerCase() === 'true'
}

// Test plan for checking the whole production flow with a real charge: checkout, webhook
// and Plus grant. Only the accounts below can buy it. It renews monthly like the real
// monthly plan, so cancel and refund it in Asaas after the test.
export const PLUS_TEST_PLAN_KEY = 'test'
export const PLUS_TEST_PLAN = Object.freeze({
  key: PLUS_TEST_PLAN_KEY,
  cycle: 'MONTHLY' as AsaasSubscriptionCycle,
  months: 1,
  amount: 1,
  itemName: 'SharkType Plus — Teste',
  itemDescription: 'Plano de teste do SharkType Plus',
})

// Account ids (auth.users.id) allowed to buy the test plan. Ids, not usernames, because a
// username can be changed and then claimed by someone else.
const PLUS_TEST_PLAN_USER_IDS: ReadonlySet<string> = new Set([
  '381a1b8d-cdb5-4d22-ad8c-7533f1aba741', // murilo
])

export function canUsePlusTestPlan(userId: string | null | undefined): boolean {
  return Boolean(userId && PLUS_TEST_PLAN_USER_IDS.has(userId))
}

export function getPlusPrice(): number {
  return getPlusPlan('monthly').amount
}
