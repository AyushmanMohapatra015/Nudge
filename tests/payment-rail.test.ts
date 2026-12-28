import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PAYPAL_LIVE_BASE_URL,
  PAYPAL_SANDBOX_BASE_URL,
  allocateMilestones,
  applyManualPayment,
  computeTaxedTotal,
  currencyCodeSchema,
  currencyMinorUnitDigits,
  formatMinorUnits,
  milestoneSpecSchema,
  presetMilestones,
  resolvePayPalBaseUrl,
  summarizeBalancesByCurrency,
  taxBpsSchema,
  type BalanceInvoiceInput,
  type ManualInvoiceState,
  type ManualPaymentRecord,
} from '../lib/payment-rail';

test('ISO-4217 currency minor-unit digits and formatting handle 0, 2, and 3 decimals and fail closed on unknown codes', () => {
  assert.equal(currencyCodeSchema.safeParse('USD').success, true);
  assert.equal(currencyCodeSchema.safeParse('usd').success, false);
  assert.equal(currencyCodeSchema.safeParse('US').success, false);
  assert.equal(currencyCodeSchema.safeParse('USDD').success, false);

  for (const code of ['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD']) {
    assert.equal(currencyMinorUnitDigits(code), 2);
  }
  for (const code of ['JPY', 'KRW', 'VND']) {
    assert.equal(currencyMinorUnitDigits(code), 0);
  }
  for (const code of ['KWD', 'BHD', 'OMR']) {
    assert.equal(currencyMinorUnitDigits(code), 3);
  }

  assert.equal(formatMinorUnits(12345, 'USD'), '$123.45');
  assert.equal(formatMinorUnits(0, 'USD'), '$0.00');
  assert.equal(formatMinorUnits(5000, 'JPY'), '¥5,000');
  assert.equal(formatMinorUnits(12345, 'KWD'), 'KWD\u00A012.345');

  for (const bad of ['ZZZ', 'XXX', 'BTC', 'FOO', 'usd', 'USD ', '', '123']) {
    assert.throws(() => currencyMinorUnitDigits(bad));
    assert.throws(() => formatMinorUnits(100, bad));
  }

  assert.throws(() => formatMinorUnits(12.5, 'USD'));
  assert.throws(() => formatMinorUnits(Number.NaN, 'USD'));
});

test('BigInt basis-point tax calculator rounds half-up accurately and preserves subtotal + tax === total', () => {
  const oddRoundUp = computeTaxedTotal(333, 150);
  assert.equal(oddRoundUp.subtotalMinor, 333);
  assert.equal(oddRoundUp.taxBps, 150);
  assert.equal(oddRoundUp.taxMinor, 5);
  assert.equal(oddRoundUp.totalMinor, 338);
  assert.equal(oddRoundUp.subtotalMinor + oddRoundUp.taxMinor, oddRoundUp.totalMinor);

  const exactHalf = computeTaxedTotal(100, 50);
  assert.equal(exactHalf.taxMinor, 1);
  assert.equal(exactHalf.totalMinor, 101);

  const justBelowHalf = computeTaxedTotal(99, 50);
  assert.equal(justBelowHalf.taxMinor, 0);
  assert.equal(justBelowHalf.totalMinor, 99);

  const zeroTax = computeTaxedTotal(25000, 0);
  assert.equal(zeroTax.taxMinor, 0);
  assert.equal(zeroTax.totalMinor, 25000);

  const maxTax = computeTaxedTotal(333, 5000);
  assert.equal(maxTax.taxMinor, 167);
  assert.equal(maxTax.totalMinor, 500);
  assert.equal(maxTax.subtotalMinor + maxTax.taxMinor, maxTax.totalMinor);

  assert.equal(taxBpsSchema.safeParse(0).success, true);
  assert.equal(taxBpsSchema.safeParse(5000).success, true);
  assert.equal(taxBpsSchema.safeParse(-1).success, false);
  assert.equal(taxBpsSchema.safeParse(5001).success, false);
  assert.equal(taxBpsSchema.safeParse(150.5).success, false);

  assert.throws(() => computeTaxedTotal(-1, 100));
  assert.throws(() => computeTaxedTotal(100.5, 100));
  assert.throws(() => computeTaxedTotal(100, 5001));
});

test('milestone allocator conserves exact integer totals across uneven splits and presets', () => {
  const exactThreeWay = allocateMilestones(10_000, [
    { label: 'Phase 1', basisPoints: 3334, dueDate: '2026-11-01' },
    { label: 'Phase 2', basisPoints: 3333, dueDate: '2026-11-15' },
    { label: 'Phase 3', basisPoints: 3333, dueDate: '2026-11-30' },
  ]);
  assert.deepEqual(
    exactThreeWay.map(m => m.amountMinor),
    [3334, 3333, 3333],
  );
  assert.equal(exactThreeWay[0].dueDate, '2026-11-01');

  const hundredSplitA = allocateMilestones(100, [
    { label: 'Phase 1', basisPoints: 3334 },
    { label: 'Phase 2', basisPoints: 3333 },
    { label: 'Phase 3', basisPoints: 3333 },
  ]);
  assert.deepEqual(
    hundredSplitA.map(m => m.amountMinor),
    [34, 33, 33],
  );

  const hundredSplitB = allocateMilestones(100, [
    { label: 'Phase 1', basisPoints: 3333 },
    { label: 'Phase 2', basisPoints: 3333 },
    { label: 'Phase 3', basisPoints: 3334 },
  ]);
  assert.deepEqual(
    hundredSplitB.map(m => m.amountMinor),
    [33, 33, 34],
  );

  const tinyTotal = allocateMilestones(1, [
    { label: 'Phase 1', basisPoints: 3334 },
    { label: 'Phase 2', basisPoints: 3333 },
    { label: 'Phase 3', basisPoints: 3333 },
  ]);
  assert.deepEqual(
    tinyTotal.map(m => m.amountMinor),
    [1, 0, 0],
  );

  for (const preset of ['lump_sum', 'fifty_fifty', 'deposit_mid_final'] as const) {
    const specs = presetMilestones(preset);
    assert.equal(milestoneSpecSchema.safeParse(specs).success, true);
    const allocated = allocateMilestones(123_457, specs);
    let allocatedSum: number = 0;
    for (const item of allocated) {
      assert.ok(item.amountMinor >= 0);
      allocatedSum += item.amountMinor;
    }
    assert.equal(allocatedSum, 123_457);
  }

  assert.throws(() =>
    allocateMilestones(10_000, [
      { label: 'A', basisPoints: 5000 },
      { label: 'B', basisPoints: 4999 },
    ]),
  );
  assert.throws(() => allocateMilestones(10_000, []));
  assert.throws(() => allocateMilestones(-100, presetMilestones('lump_sum')));
});

test('resolvePayPalBaseUrl enforces double opt-in gate before enabling live PayPal endpoint', () => {
  assert.deepEqual(resolvePayPalBaseUrl({}), {
    rail: 'paypal_sandbox',
    baseUrl: PAYPAL_SANDBOX_BASE_URL,
  });

  assert.deepEqual(resolvePayPalBaseUrl({ NUDGE_PAYPAL_ENV: 'live' }), {
    rail: 'paypal_sandbox',
    baseUrl: PAYPAL_SANDBOX_BASE_URL,
  });

  assert.deepEqual(resolvePayPalBaseUrl({ NUDGE_ALLOW_LIVE_PAYMENTS: 'true' }), {
    rail: 'paypal_sandbox',
    baseUrl: PAYPAL_SANDBOX_BASE_URL,
  });

  assert.deepEqual(
    resolvePayPalBaseUrl({ NUDGE_PAYPAL_ENV: 'LIVE', NUDGE_ALLOW_LIVE_PAYMENTS: 'true' }),
    {
      rail: 'paypal_sandbox',
      baseUrl: PAYPAL_SANDBOX_BASE_URL,
    },
  );

  assert.deepEqual(
    resolvePayPalBaseUrl({ NUDGE_PAYPAL_ENV: 'live', NUDGE_ALLOW_LIVE_PAYMENTS: '1' }),
    {
      rail: 'paypal_sandbox',
      baseUrl: PAYPAL_SANDBOX_BASE_URL,
    },
  );

  assert.deepEqual(
    resolvePayPalBaseUrl({ NUDGE_PAYPAL_ENV: 'live', NUDGE_ALLOW_LIVE_PAYMENTS: 'true' }),
    {
      rail: 'paypal_live',
      baseUrl: PAYPAL_LIVE_BASE_URL,
    },
  );
});

test('applyManualPayment handles partial-to-paid lifecycle and rejects invalid transitions and duplicates', () => {
  const initial: ManualInvoiceState = {
    id: 'fictional-inv-001',
    currency: 'USD',
    status: 'UNPAID',
    amountMinor: 100_000,
    outstandingMinor: 100_000,
    dueDate: '2026-11-15',
    payments: [],
  };
  const initialSnapshot = structuredClone(initial);

  const firstPayment: ManualPaymentRecord = {
    id: 'fictional-pay-001',
    invoiceId: 'fictional-inv-001',
    method: 'ach',
    amountMinor: 40_000,
    currency: 'USD',
    referenceCode: '  ACH-FICTIONAL-1001  ',
    note: 'First milestone ACH settlement',
    recordedAt: '2026-11-01T10:00:00Z',
    recordedBy: 'owner',
  };

  const step1 = applyManualPayment(initial, firstPayment);
  assert.deepEqual(initial, initialSnapshot, 'input state must remain immutable');
  assert.equal(step1.state.status, 'PARTIALLY_PAID');
  assert.equal(step1.state.outstandingMinor, 60_000);
  assert.equal(step1.state.payments.length, 1);
  assert.equal(step1.entry.referenceCode, 'ACH-FICTIONAL-1001');

  // Reject duplicate referenceCode (trimmed + case-insensitive)
  assert.throws(() =>
    applyManualPayment(step1.state, {
      ...firstPayment,
      id: 'fictional-pay-002',
      referenceCode: 'ach-fictional-1001',
      amountMinor: 10_000,
    }),
  );

  // Reject currency mismatch
  assert.throws(() =>
    applyManualPayment(step1.state, {
      ...firstPayment,
      id: 'fictional-pay-003',
      currency: 'EUR',
      referenceCode: 'SEPA-FICTIONAL-2001',
      amountMinor: 10_000,
    }),
  );

  // Reject overpayment
  assert.throws(() =>
    applyManualPayment(step1.state, {
      ...firstPayment,
      id: 'fictional-pay-004',
      referenceCode: 'WIRE-FICTIONAL-3001',
      amountMinor: 60_001,
    }),
  );

  // Reject zero / negative amounts
  assert.throws(() =>
    applyManualPayment(step1.state, {
      ...firstPayment,
      id: 'fictional-pay-005',
      referenceCode: 'UPI-FICTIONAL-4001',
      amountMinor: 0,
    }),
  );

  // Final settlement transitions to PAID
  const step2 = applyManualPayment(step1.state, {
    id: 'fictional-pay-006',
    invoiceId: 'fictional-inv-001',
    method: 'wire',
    amountMinor: 60_000,
    currency: 'USD',
    referenceCode: 'WIRE-FICTIONAL-5001',
    recordedAt: '2026-11-10T15:30:00Z',
    recordedBy: 'owner',
  });
  assert.equal(step2.state.status, 'PAID');
  assert.equal(step2.state.outstandingMinor, 0);
  assert.equal(step2.state.payments.length, 2);

  // Reject payment after PAID
  assert.throws(() =>
    applyManualPayment(step2.state, {
      ...firstPayment,
      id: 'fictional-pay-007',
      referenceCode: 'CHECK-FICTIONAL-6001',
      amountMinor: 100,
    }),
  );

  // Reject DRAFT and CANCELLED invoices
  assert.throws(() =>
    applyManualPayment({ ...initial, status: 'DRAFT' }, firstPayment),
  );
  assert.throws(() =>
    applyManualPayment({ ...initial, status: 'CANCELLED', outstandingMinor: 0 }, firstPayment),
  );
});

test('summarizeBalancesByCurrency strictly partitions USD, EUR, and JPY without cross-currency summing and makes zero network calls', () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls: number = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Network calls are forbidden in payment-rail.');
  };

  try {
    const invoices: BalanceInvoiceInput[] = [
      { currency: 'USD', status: 'PARTIALLY_PAID', amountMinor: 100_000, outstandingMinor: 40_000, dueDate: '2026-10-01' },
      { currency: 'USD', status: 'PAID', amountMinor: 50_000, outstandingMinor: 0, dueDate: '2026-10-05' },
      { currency: 'USD', status: 'DRAFT', amountMinor: 99_999, outstandingMinor: 99_999, dueDate: '2026-09-01' },
      { currency: 'EUR', status: 'UNPAID', amountMinor: 80_000, outstandingMinor: 80_000, dueDate: '2026-12-01' },
      { currency: 'EUR', status: 'CANCELLED', amountMinor: 20_000, outstandingMinor: 0, dueDate: '2026-09-01' },
      { currency: 'JPY', status: 'UNPAID', amountMinor: 150_000, outstandingMinor: 150_000, dueDate: '2026-10-10' },
    ];

    const summary = summarizeBalancesByCurrency(invoices, '2026-11-01');
    assert.deepEqual(Object.keys(summary).sort(), ['EUR', 'JPY', 'USD']);

    assert.deepEqual(summary.USD, {
      currency: 'USD',
      billedMinor: 150_000,
      collectedMinor: 110_000,
      outstandingMinor: 40_000,
      overdueMinor: 40_000,
      invoiceCount: 2,
    });

    assert.deepEqual(summary.EUR, {
      currency: 'EUR',
      billedMinor: 80_000,
      collectedMinor: 0,
      outstandingMinor: 80_000,
      overdueMinor: 0,
      invoiceCount: 1,
    });

    assert.deepEqual(summary.JPY, {
      currency: 'JPY',
      billedMinor: 150_000,
      collectedMinor: 0,
      outstandingMinor: 150_000,
      overdueMinor: 150_000,
      invoiceCount: 1,
    });

    assert.throws(() =>
      summarizeBalancesByCurrency(
        [{ currency: 'ZZZ', status: 'UNPAID', amountMinor: 1000, outstandingMinor: 1000 }],
        '2026-11-01',
      ),
    );
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
