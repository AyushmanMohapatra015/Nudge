import { z } from 'zod';

export const PAYPAL_SANDBOX_BASE_URL: string = 'https://api-m.sandbox.paypal.com';
export const PAYPAL_LIVE_BASE_URL: string = 'https://api-m.paypal.com';

export type PaymentRailKind = 'paypal_sandbox' | 'paypal_live' | 'manual_transfer';

export type ResolvedPayPalConfig = {
  rail: 'paypal_sandbox' | 'paypal_live';
  baseUrl: string;
};

export const MANUAL_PAYMENT_METHODS = [
  'bank_transfer',
  'ach',
  'sepa',
  'upi',
  'wire',
  'check',
  'other',
] as const;

export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number];

export const manualPaymentMethodSchema = z.enum(MANUAL_PAYMENT_METHODS);

export const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter uppercase ISO-4217 code.');

export const taxBpsSchema = z
  .number()
  .int('Tax rate in basis points must be an integer.')
  .min(0, 'Tax rate cannot be negative.')
  .max(5000, 'Tax rate cannot exceed 5000 basis points (50.00%).');

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const isoTimestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

function buildSupportedCurrencySet(): ReadonlySet<string> {
  if (typeof Intl.supportedValuesOf === 'function') {
    return new Set(Intl.supportedValuesOf('currency'));
  }
  return new Set([
    'USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD', 'NZD', 'CHF', 'SGD', 'HKD',
    'SEK', 'NOK', 'DKK', 'PLN', 'MXN', 'BRL', 'ZAR', 'AED', 'SAR',
    'JPY', 'KRW', 'VND',
    'KWD', 'BHD', 'OMR',
  ]);
}

const SUPPORTED_ISO_CURRENCIES: ReadonlySet<string> = buildSupportedCurrencySet();

function assertSafeNonNegativeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer.`);
  }
}

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a safe integer.`);
  }
}

/**
 * Returns the ISO-4217 minor-unit decimal precision (0, 2, or 3) for a currency code.
 * Fails closed on malformed or unknown currency codes.
 */
export function currencyMinorUnitDigits(currency: string): 0 | 2 | 3 {
  const parsed = currencyCodeSchema.safeParse(currency);
  if (!parsed.success || !SUPPORTED_ISO_CURRENCIES.has(parsed.data)) {
    throw new Error(`Unsupported ISO-4217 currency code: ${String(currency)}`);
  }

  const digits = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: parsed.data,
  }).resolvedOptions().maximumFractionDigits;

  if (digits !== 0 && digits !== 2 && digits !== 3) {
    throw new Error(`Unsupported minor-unit precision (${String(digits)}) for currency ${parsed.data}.`);
  }
  return digits;
}

/**
 * Formats an exact integer minor-unit amount for display in the given ISO-4217 currency.
 * Conversion to a decimal value occurs only at final display string formatting.
 */
export function formatMinorUnits(amountMinor: number, currency: string, locale: string = 'en-US'): string {
  assertSafeInteger(amountMinor, 'Amount in minor units');
  const digits: 0 | 2 | 3 = currencyMinorUnitDigits(currency);
  const divisor: number = 10 ** digits;
  const displayValue: number = amountMinor === 0 ? 0 : amountMinor / divisor;

  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(displayValue);
}

export type TaxCalculationResult = {
  subtotalMinor: number;
  taxBps: number;
  taxMinor: number;
  totalMinor: number;
};

/**
 * Computes tax in integer minor units using BigInt arithmetic with half-up rounding.
 * Guarantees subtotalMinor + taxMinor === totalMinor.
 */
export function computeTaxedTotal(subtotalMinor: number, taxBps: number): TaxCalculationResult {
  assertSafeNonNegativeInteger(subtotalMinor, 'Subtotal in minor units');
  const validatedBps: number = taxBpsSchema.parse(taxBps);

  const subtotalBig: bigint = BigInt(subtotalMinor);
  const bpsBig: bigint = BigInt(validatedBps);
  const taxBig: bigint = (subtotalBig * bpsBig + 5_000n) / 10_000n;
  const totalBig: bigint = subtotalBig + taxBig;

  if (totalBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Taxed total exceeds safe integer range.');
  }

  const taxMinor: number = Number(taxBig);
  const totalMinor: number = Number(totalBig);

  return {
    subtotalMinor,
    taxBps: validatedBps,
    taxMinor,
    totalMinor,
  };
}

export const milestoneItemSchema = z
  .object({
    label: z.string().trim().min(1, 'Milestone label is required.').max(120),
    basisPoints: z.number().int().min(1).max(10_000),
    dueDate: z.string().regex(isoDatePattern, 'Milestone dueDate must be YYYY-MM-DD.').optional(),
  })
  .strict();

export const milestoneSpecSchema = z
  .array(milestoneItemSchema)
  .min(1, 'At least 1 milestone is required.')
  .max(12, 'At most 12 milestones are supported.')
  .refine(
    items => {
      let sum: number = 0;
      for (const item of items) {
        sum += item.basisPoints;
      }
      return sum === 10_000;
    },
    'Milestone basisPoints must sum to exactly 10000.',
  );

export type MilestoneSpec = z.infer<typeof milestoneItemSchema>;

export type AllocatedMilestone = {
  index: number;
  label: string;
  basisPoints: number;
  amountMinor: number;
  dueDate?: string;
};

/**
 * Allocates an integer minor-unit total across 1..12 milestones whose basisPoints sum to 10000.
 *
 * Remainder conservation strategy: Largest-Remainder (Hamilton) method using exact BigInt
 * numerators (`totalMinor * basisPoints`). Any leftover minor units after floor division by 10000
 * are distributed +1 each to the milestones with the largest exact remainders, breaking ties
 * deterministically by ascending milestone index. Guarantees `sum(amounts) === totalMinor` and
 * every milestone `amountMinor >= 0`.
 */
export function allocateMilestones(totalMinor: number, specs: readonly MilestoneSpec[]): AllocatedMilestone[] {
  assertSafeNonNegativeInteger(totalMinor, 'Total in minor units');
  const validatedSpecs: MilestoneSpec[] = milestoneSpecSchema.parse(specs);

  const totalBig: bigint = BigInt(totalMinor);
  const baseAllocations: { index: number; floorBig: bigint; remainderBig: bigint }[] = [];
  let floorSum: bigint = 0n;

  for (let i: number = 0; i < validatedSpecs.length; i++) {
    const product: bigint = totalBig * BigInt(validatedSpecs[i].basisPoints);
    const floorBig: bigint = product / 10_000n;
    const remainderBig: bigint = product % 10_000n;
    floorSum += floorBig;
    baseAllocations.push({ index: i, floorBig, remainderBig });
  }

  const leftoverCount: number = Number(totalBig - floorSum);
  const ranked = [...baseAllocations].sort((a, b) => {
    if (b.remainderBig !== a.remainderBig) {
      return b.remainderBig > a.remainderBig ? 1 : -1;
    }
    return a.index - b.index;
  });

  const bonusIndices = new Set<number>();
  for (let i: number = 0; i < leftoverCount; i++) {
    bonusIndices.add(ranked[i].index);
  }

  return validatedSpecs.map((spec, index) => {
    const base: bigint = baseAllocations[index].floorBig;
    const bonus: bigint = bonusIndices.has(index) ? 1n : 0n;
    const amountMinor: number = Number(base + bonus);
    return {
      index,
      label: spec.label,
      basisPoints: spec.basisPoints,
      amountMinor,
      ...(spec.dueDate !== undefined ? { dueDate: spec.dueDate } : {}),
    };
  });
}

export type MilestonePreset = 'lump_sum' | 'fifty_fifty' | 'deposit_mid_final';

export function presetMilestones(preset: MilestonePreset): MilestoneSpec[] {
  switch (preset) {
    case 'lump_sum':
      return [{ label: 'Full payment', basisPoints: 10_000 }];
    case 'fifty_fifty':
      return [
        { label: 'Deposit (50%)', basisPoints: 5_000 },
        { label: 'Final payment (50%)', basisPoints: 5_000 },
      ];
    case 'deposit_mid_final':
      return [
        { label: 'Deposit (40%)', basisPoints: 4_000 },
        { label: 'Midpoint milestone (30%)', basisPoints: 3_000 },
        { label: 'Final delivery (30%)', basisPoints: 3_000 },
      ];
  }
}

/**
 * Resolves the PayPal API base URL with a strict double opt-in gate for live payments.
 * Defaults to sandbox unless BOTH `NUDGE_PAYPAL_ENV === 'live'` AND
 * `NUDGE_ALLOW_LIVE_PAYMENTS === 'true'` are explicitly set.
 */
export function resolvePayPalBaseUrl(env?: Record<string, string | undefined>): ResolvedPayPalConfig {
  const source: Record<string, string | undefined> = env ?? process.env;
  const isLiveEnv: boolean = source.NUDGE_PAYPAL_ENV === 'live';
  const allowLive: boolean = source.NUDGE_ALLOW_LIVE_PAYMENTS === 'true';

  if (isLiveEnv && allowLive) {
    return { rail: 'paypal_live', baseUrl: PAYPAL_LIVE_BASE_URL };
  }
  return { rail: 'paypal_sandbox', baseUrl: PAYPAL_SANDBOX_BASE_URL };
}

export const manualPaymentRecordSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    invoiceId: z.string().trim().min(1).max(120),
    method: manualPaymentMethodSchema,
    amountMinor: z
      .number()
      .int('Payment amount must be an integer in minor units.')
      .positive('Payment amount must be greater than zero.')
      .refine(Number.isSafeInteger, 'Payment amount must be a safe integer.'),
    currency: currencyCodeSchema.refine(code => SUPPORTED_ISO_CURRENCIES.has(code), 'Unsupported ISO-4217 currency code.'),
    referenceCode: z.string().trim().min(1, 'Reference code is required.').max(120),
    note: z.string().trim().max(500).optional(),
    recordedAt: z
      .string()
      .trim()
      .refine(
        value => isoTimestampPattern.test(value) && !Number.isNaN(Date.parse(value)),
        'recordedAt must be a valid ISO-8601 timestamp.',
      ),
    recordedBy: z.literal('owner'),
  })
  .strict();

export type ManualPaymentRecord = z.infer<typeof manualPaymentRecordSchema>;

export type ManualInvoiceStatus = 'DRAFT' | 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'CANCELLED';

export type ManualInvoiceState = {
  id: string;
  currency: string;
  status: ManualInvoiceStatus;
  amountMinor: number;
  outstandingMinor: number;
  dueDate: string;
  payments: readonly ManualPaymentRecord[];
};

export type ApplyManualPaymentResult = {
  state: ManualInvoiceState;
  entry: ManualPaymentRecord;
};

/**
 * Pure reducer that validates and records a manual partial or full payment against an invoice.
 * Rejects draft/cancelled/paid invoices, currency mismatches, non-positive amounts, overpayments,
 * and duplicate reference codes (trimmed, case-insensitive). Returns an immutable next state.
 */
export function applyManualPayment(
  state: ManualInvoiceState,
  input: ManualPaymentRecord,
): ApplyManualPaymentResult {
  currencyMinorUnitDigits(state.currency);
  assertSafeNonNegativeInteger(state.amountMinor, 'Invoice amountMinor');
  assertSafeNonNegativeInteger(state.outstandingMinor, 'Invoice outstandingMinor');
  if (state.amountMinor <= 0 || state.outstandingMinor > state.amountMinor) {
    throw new Error('Invoice state has invalid balance bounds.');
  }

  if (state.status === 'DRAFT') {
    throw new Error('Cannot apply a manual payment to a draft invoice.');
  }
  if (state.status === 'CANCELLED') {
    throw new Error('Cannot apply a manual payment to a cancelled invoice.');
  }
  if (state.status === 'PAID' || state.outstandingMinor === 0) {
    throw new Error('Invoice is already paid in full.');
  }

  const entry: ManualPaymentRecord = manualPaymentRecordSchema.parse(input);
  currencyMinorUnitDigits(entry.currency);

  if (entry.invoiceId !== state.id) {
    throw new Error('Manual payment invoiceId does not match the target invoice.');
  }
  if (entry.currency !== state.currency) {
    throw new Error(`Currency mismatch: payment is in ${entry.currency} but invoice is in ${state.currency}.`);
  }
  if (entry.amountMinor > state.outstandingMinor) {
    throw new Error('Manual payment exceeds the remaining outstanding balance.');
  }

  const normalizedRef: string = entry.referenceCode.trim().toLowerCase();
  const duplicateRef: boolean = state.payments.some(
    existing => existing.referenceCode.trim().toLowerCase() === normalizedRef,
  );
  if (duplicateRef) {
    throw new Error(`Duplicate manual payment reference code: ${entry.referenceCode}`);
  }

  const duplicateId: boolean = state.payments.some(existing => existing.id === entry.id);
  if (duplicateId) {
    throw new Error(`Duplicate manual payment id: ${entry.id}`);
  }

  const nextOutstandingMinor: number = state.outstandingMinor - entry.amountMinor;
  const nextStatus: ManualInvoiceStatus = nextOutstandingMinor === 0 ? 'PAID' : 'PARTIALLY_PAID';

  const nextState: ManualInvoiceState = {
    ...state,
    status: nextStatus,
    outstandingMinor: nextOutstandingMinor,
    payments: [...state.payments, entry],
  };

  return { state: nextState, entry };
}

export type BalanceInvoiceInput = {
  currency: string;
  status: ManualInvoiceStatus | 'OTHER';
  amountMinor: number;
  outstandingMinor: number;
  dueDate?: string;
};

export type CurrencyBalanceSummary = {
  currency: string;
  billedMinor: number;
  collectedMinor: number;
  outstandingMinor: number;
  overdueMinor: number;
  invoiceCount: number;
};

/**
 * Aggregates invoice balances strictly partitioned by ISO-4217 currency code.
 * Never sums amounts across different currencies. Excludes DRAFT and CANCELLED invoices.
 */
export function summarizeBalancesByCurrency(
  invoices: readonly BalanceInvoiceInput[],
  asOfDate: string = new Date().toISOString().slice(0, 10),
): Record<string, CurrencyBalanceSummary> {
  if (!isoDatePattern.test(asOfDate)) {
    throw new Error('asOfDate must be formatted as YYYY-MM-DD.');
  }

  const summaries: Record<string, CurrencyBalanceSummary> = {};

  for (const invoice of invoices) {
    currencyMinorUnitDigits(invoice.currency);
    assertSafeNonNegativeInteger(invoice.amountMinor, 'Invoice amountMinor');
    assertSafeNonNegativeInteger(invoice.outstandingMinor, 'Invoice outstandingMinor');
    if (invoice.outstandingMinor > invoice.amountMinor) {
      throw new Error('Invoice outstandingMinor cannot exceed amountMinor.');
    }

    if (invoice.status === 'DRAFT' || invoice.status === 'CANCELLED') {
      continue;
    }

    let bucket: CurrencyBalanceSummary | undefined = summaries[invoice.currency];
    if (!bucket) {
      bucket = {
        currency: invoice.currency,
        billedMinor: 0,
        collectedMinor: 0,
        outstandingMinor: 0,
        overdueMinor: 0,
        invoiceCount: 0,
      };
      summaries[invoice.currency] = bucket;
    }

    const collected: number = invoice.amountMinor - invoice.outstandingMinor;
    bucket.billedMinor += invoice.amountMinor;
    bucket.collectedMinor += collected;
    bucket.outstandingMinor += invoice.outstandingMinor;
    bucket.invoiceCount += 1;

    const isOpen: boolean = invoice.status === 'UNPAID' || invoice.status === 'PARTIALLY_PAID';
    const isOverdue: boolean =
      isOpen &&
      invoice.outstandingMinor > 0 &&
      invoice.dueDate !== undefined &&
      isoDatePattern.test(invoice.dueDate) &&
      invoice.dueDate < asOfDate;

    if (isOverdue) {
      bucket.overdueMinor += invoice.outstandingMinor;
    }
  }

  return summaries;
}
