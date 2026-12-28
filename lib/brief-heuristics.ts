import { parseUsdCents, validateBriefCandidate, type BriefCandidate } from './brief';

export const BRIEF_HEURISTIC_DISCLAIMER =
  'Deterministic heuristic extraction only. Human owner review and explicit confirmation of all fields, scope, and terms remain required.';

export const BRIEF_HEURISTIC_MAX_CHARS = 10000;
export const BRIEF_HEURISTIC_MAX_CLAUSES = 12;

export type BriefHeuristicResult = {
  source: 'heuristic';
  advisoryOnly: true;
  disclaimer: string;
  candidate: BriefCandidate;
};

type SourceLine = {
  text: string;
  start: number;
  end: number;
};

type SpanMatch = {
  value: string;
  start: number;
  end: number;
};

type CurrencyAmountMatch = {
  code: string;
  codeStart: number;
  codeEnd: number;
  amountText: string;
  amountStart: number;
  amountEnd: number;
  lineIndex: number;
};

type BareDollarMatch = {
  amountText: string;
  start: number;
  end: number;
  lineIndex: number;
};

const ISO_CURRENCIES = new Set<string>([
  'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'INR', 'JPY', 'CHF', 'SGD',
  'HKD', 'SEK', 'NOK', 'DKK', 'MXN', 'BRL', 'ZAR', 'AED', 'PLN', 'KRW',
  'CNY', 'TWD', 'THB', 'IDR', 'MYR', 'PHP', 'CZK', 'HUF', 'ILS', 'TRY',
]);

// Bounded, linear-time regular expressions (no nested quantifiers; comma-grouped numbers precede plain digits).
const TITLE_LABEL_RE = /^[ \t]*(?:project(?:[ \t]+title)?|title)[ \t]*:[ \t]*/i;
const CLIENT_LABEL_RE = /^[ \t]*(?:client(?:[ \t]+name)?|customer(?:[ \t]+name)?)[ \t]*:[ \t]*/i;
const META_LABEL_RE = /^(?:client(?:[ \t]+name)?|customer(?:[ \t]+name)?|project(?:[ \t]+title)?|title|email|contact)[ \t]*:/i;
const BULLET_OR_NUMBER_RE = /^[ \t]*(?:[-*\u2022]|\d{1,2}[.)])[ \t]+/;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,24}\b/g;
const STRICT_EMAIL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9])?@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const CODE_FIRST_AMOUNT_RE = /\b([A-Z]{3})[ \t]*\$?[ \t]*((?:[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,5}|0)(?:\.\d{1,4})?)(?![\d,])/g;
const AMOUNT_FIRST_CODE_RE = /(?:\$[ \t]*)?\b((?:[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,5}|0)(?:\.\d{1,4})?)[ \t]+([A-Z]{3})\b/g;
const BARE_DOLLAR_RE = /\$[ \t]*((?:[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,5}|0)(?:\.\d{1,4})?)(?![\d,])/g;
const TENTATIVE_PRICE_RE = /\b(?:budget|estimate|estimated|around|approx(?:imately)?|up[ \t]+to|ceiling|quote|quoted|roughly|ballpark|tentative|not[ \t]+to[ \t]+exceed|max(?:imum)?)\b/i;
const PAYMENT_TERMS_RE = /\b(?:deposit|milestones?|retainer|tax(?:es)?|vat|gst|discounts?|net[ \t]*(?:15|30|45|60)|upfront)\b|\b\d{1,3}%/gi;

function scanLines(notes: string): SourceLine[] {
  const lines: SourceLine[] = [];
  let cursor: number = 0;
  while (cursor <= notes.length) {
    const nl: number = notes.indexOf('\n', cursor);
    const lineEnd: number = nl === -1 ? notes.length : nl;
    const trimCrEnd: number = lineEnd > cursor && notes.charCodeAt(lineEnd - 1) === 13 ? lineEnd - 1 : lineEnd;
    lines.push({
      text: notes.slice(cursor, trimCrEnd),
      start: cursor,
      end: trimCrEnd,
    });
    if (nl === -1) break;
    cursor = nl + 1;
  }
  return lines;
}

function trimmedSpan(notes: string, start: number, end: number): SpanMatch | null {
  let s: number = start;
  let e: number = end;
  while (s < e && /\s/.test(notes[s])) s++;
  while (e > s && /\s/.test(notes[e - 1])) e--;
  if (s >= e) return null;
  return { value: notes.slice(s, e), start: s, end: e };
}

function normalizePriceKey(amountText: string): string {
  const plain: string = amountText.replaceAll(',', '');
  const parts: string[] = plain.split('.');
  const whole: string = parts[0] ?? '0';
  const dec: string = (parts[1] ?? '').replace(/0+$/, '');
  return dec.length > 0 ? `${whole}.${dec}` : whole;
}

function isValidEmail(value: string): boolean {
  if (value.length > 150 || value.includes('..')) return false;
  return STRICT_EMAIL_RE.test(value);
}

function extractLabelledValues(notes: string, lines: SourceLine[], labelRe: RegExp): SpanMatch[] {
  const found: SpanMatch[] = [];
  for (const line of lines) {
    const match = labelRe.exec(line.text);
    if (!match) continue;
    const valueStart: number = line.start + match[0].length;
    const span = trimmedSpan(notes, valueStart, line.end);
    if (span) found.push(span);
  }
  return found;
}

function lineIndexForOffset(lines: SourceLine[], offset: number): number {
  for (let i: number = 0; i < lines.length; i++) {
    if (offset >= lines[i].start && offset <= lines[i].end) return i;
  }
  return 0;
}

/**
 * Deterministic, zero-AI brief heuristic extractor.
 * Produces a BriefCandidate verified against `validateBriefCandidate(candidate, notes)`
 * with exact UTF-16 [start, end] offsets for every extracted field and clause.
 */
export function extractBriefHeuristic(notes: string): BriefHeuristicResult {
  if (typeof notes !== 'string' || !notes.trim() || notes.length > BRIEF_HEURISTIC_MAX_CHARS) {
    throw new Error('Brief notes must contain 1–10,000 characters.');
  }

  const lines: SourceLine[] = scanLines(notes);
  const evidence: BriefCandidate['evidence'] = [];
  const unresolved: BriefCandidate['unresolved'] = [];

  const addUnresolved = (
    field: BriefCandidate['unresolved'][number]['field'],
    kind: BriefCandidate['unresolved'][number]['kind'],
    question: string,
  ): void => {
    if (unresolved.length >= 20) return;
    if (!unresolved.some(item => item.field === field && item.kind === kind)) {
      unresolved.push({ field, kind, question });
    }
  };

  // 1. Explicitly labelled Project / Title line
  const titleMatches: SpanMatch[] = extractLabelledValues(notes, lines, TITLE_LABEL_RE)
    .filter(span => span.value.length >= 3 && span.value.length <= 120);
  const distinctTitles = new Map<string, SpanMatch>();
  for (const item of titleMatches) {
    const key: string = item.value.toLowerCase();
    if (!distinctTitles.has(key)) distinctTitles.set(key, item);
  }
  let title: string | null = null;
  if (distinctTitles.size === 1) {
    const only: SpanMatch = [...distinctTitles.values()][0];
    title = only.value;
    evidence.push({ field: 'title', clauseIndex: null, excerpt: only.value, start: only.start, end: only.end });
  } else if (distinctTitles.size > 1) {
    addUnresolved('title', 'conflict', 'Multiple project titles were labelled in the notes; which title is confirmed?');
  } else {
    addUnresolved('title', 'missing', 'No explicitly labelled project title was found; what is the confirmed project title?');
  }

  // 2. Explicitly labelled Client line
  const clientMatches: SpanMatch[] = extractLabelledValues(notes, lines, CLIENT_LABEL_RE)
    .filter(span => span.value.length >= 2 && span.value.length <= 100 && !isValidEmail(span.value));
  const distinctClients = new Map<string, SpanMatch>();
  for (const item of clientMatches) {
    const key: string = item.value.toLowerCase();
    if (!distinctClients.has(key)) distinctClients.set(key, item);
  }
  let clientName: string | null = null;
  if (distinctClients.size === 1) {
    const only: SpanMatch = [...distinctClients.values()][0];
    clientName = only.value;
    evidence.push({ field: 'clientName', clauseIndex: null, excerpt: only.value, start: only.start, end: only.end });
  } else if (distinctClients.size > 1) {
    addUnresolved('clientName', 'conflict', 'Multiple client names were labelled in the notes; which client name is confirmed?');
  } else {
    addUnresolved('clientName', 'missing', 'No explicitly labelled client name was found; what is the confirmed client name?');
  }

  // 3. Explicit email addresses (flag 2+ distinct emails as conflict)
  const distinctEmails = new Map<string, SpanMatch>();
  EMAIL_RE.lastIndex = 0;
  let emailExec: RegExpExecArray | null = EMAIL_RE.exec(notes);
  while (emailExec !== null) {
    const rawEmail: string = emailExec[0];
    if (isValidEmail(rawEmail)) {
      const key: string = rawEmail.toLowerCase();
      if (!distinctEmails.has(key)) {
        distinctEmails.set(key, {
          value: rawEmail,
          start: emailExec.index,
          end: emailExec.index + rawEmail.length,
        });
      }
    }
    emailExec = EMAIL_RE.exec(notes);
  }

  let clientEmail: string | null = null;
  if (distinctEmails.size === 1) {
    const only: SpanMatch = [...distinctEmails.values()][0];
    clientEmail = only.value;
    evidence.push({ field: 'clientEmail', clauseIndex: null, excerpt: only.value, start: only.start, end: only.end });
  } else if (distinctEmails.size > 1) {
    addUnresolved('clientEmail', 'conflict', 'Multiple email addresses appear in the notes; which recipient email is confirmed for this agreement?');
  } else {
    addUnresolved('clientEmail', 'missing', 'What is the confirmed client email address for this agreement?');
  }

  // 4. Currency & Amount (explicit ISO codes only; bare $ is always ambiguous)
  const isoMatches: CurrencyAmountMatch[] = [];
  const coveredAmountRanges: Array<{ start: number; end: number }> = [];

  CODE_FIRST_AMOUNT_RE.lastIndex = 0;
  let cfExec: RegExpExecArray | null = CODE_FIRST_AMOUNT_RE.exec(notes);
  while (cfExec !== null) {
    const code: string = cfExec[1];
    const amountText: string = cfExec[2];
    if (ISO_CURRENCIES.has(code)) {
      const fullStart: number = cfExec.index;
      const codeStart: number = fullStart;
      const codeEnd: number = codeStart + code.length;
      const amountOffsetInMatch: number = cfExec[0].lastIndexOf(amountText);
      const amountStart: number = fullStart + amountOffsetInMatch;
      const amountEnd: number = amountStart + amountText.length;
      isoMatches.push({
        code,
        codeStart,
        codeEnd,
        amountText,
        amountStart,
        amountEnd,
        lineIndex: lineIndexForOffset(lines, fullStart),
      });
      coveredAmountRanges.push({ start: fullStart, end: fullStart + cfExec[0].length });
    }
    cfExec = CODE_FIRST_AMOUNT_RE.exec(notes);
  }

  AMOUNT_FIRST_CODE_RE.lastIndex = 0;
  let afExec: RegExpExecArray | null = AMOUNT_FIRST_CODE_RE.exec(notes);
  while (afExec !== null) {
    const amountText: string = afExec[1];
    const code: string = afExec[2];
    const fullStart: number = afExec.index;
    const fullEnd: number = fullStart + afExec[0].length;
    const overlaps: boolean = coveredAmountRanges.some(r => fullStart < r.end && fullEnd > r.start);
    if (ISO_CURRENCIES.has(code) && !overlaps) {
      const amountOffsetInMatch: number = afExec[0].indexOf(amountText);
      const amountStart: number = fullStart + amountOffsetInMatch;
      const amountEnd: number = amountStart + amountText.length;
      const codeOffsetInMatch: number = afExec[0].lastIndexOf(code);
      const codeStart: number = fullStart + codeOffsetInMatch;
      const codeEnd: number = codeStart + code.length;
      isoMatches.push({
        code,
        codeStart,
        codeEnd,
        amountText,
        amountStart,
        amountEnd,
        lineIndex: lineIndexForOffset(lines, fullStart),
      });
      coveredAmountRanges.push({ start: fullStart, end: fullEnd });
    }
    afExec = AMOUNT_FIRST_CODE_RE.exec(notes);
  }

  const bareDollars: BareDollarMatch[] = [];
  BARE_DOLLAR_RE.lastIndex = 0;
  let bdExec: RegExpExecArray | null = BARE_DOLLAR_RE.exec(notes);
  while (bdExec !== null) {
    const fullStart: number = bdExec.index;
    const fullEnd: number = fullStart + bdExec[0].length;
    const overlaps: boolean = coveredAmountRanges.some(r => fullStart < r.end && fullEnd > r.start);
    if (!overlaps) {
      bareDollars.push({
        amountText: bdExec[1],
        start: fullStart,
        end: fullEnd,
        lineIndex: lineIndexForOffset(lines, fullStart),
      });
    }
    bdExec = BARE_DOLLAR_RE.exec(notes);
  }

  const distinctCurrencies = new Set<string>(isoMatches.map(m => m.code));
  const distinctPriceKeys = new Set<string>([
    ...isoMatches.map(m => `${m.code}:${normalizePriceKey(m.amountText)}`),
    ...bareDollars.map(m => `$:${normalizePriceKey(m.amountText)}`),
  ]);

  let currency: string | null = null;
  let amountCents: number | null = null;

  const hasBareDollar: boolean = bareDollars.length > 0;
  const hasMultiplePrices: boolean = distinctPriceKeys.size > 1;
  const hasMultipleCurrencies: boolean = distinctCurrencies.size > 1 || (distinctCurrencies.size >= 1 && hasBareDollar);

  if (hasMultipleCurrencies) {
    addUnresolved('currency', 'conflict', 'Multiple or ambiguous currencies appear in the notes; which single ISO currency applies?');
    addUnresolved('amountCents', 'conflict', 'Prices appear in multiple or ambiguous currencies; confirm the final agreed USD amount.');
  } else if (hasBareDollar && distinctCurrencies.size === 0) {
    addUnresolved(
      'currency',
      'missing',
      'A bare dollar sign ($) appears without an explicit ISO currency code such as USD; which currency applies?',
    );
    if (hasMultiplePrices) {
      addUnresolved('amountCents', 'conflict', 'Multiple dollar amounts appear without a confirmed currency; which exact USD price was agreed?');
    } else {
      addUnresolved('amountCents', 'missing', 'Confirm the agreed USD price once the currency is explicitly established.');
    }
  } else if (distinctCurrencies.size === 1) {
    const firstIso: CurrencyAmountMatch = isoMatches[0];
    currency = firstIso.code;
    evidence.push({
      field: 'currency',
      clauseIndex: null,
      excerpt: firstIso.code,
      start: firstIso.codeStart,
      end: firstIso.codeEnd,
    });

    const anyTentative: boolean = isoMatches.some(m => TENTATIVE_PRICE_RE.test(lines[m.lineIndex]?.text ?? ''));

    if (currency !== 'USD') {
      addUnresolved(
        'currency',
        'unsupported',
        `Currency ${currency} is not supported for automatic conversion; confirm how to proceed without converting currency.`,
      );
      addUnresolved(
        'amountCents',
        'missing',
        'Confirm the agreed USD price; non-USD amounts are never converted automatically.',
      );
    } else if (hasMultiplePrices) {
      addUnresolved('amountCents', 'conflict', 'Multiple or conflicting USD prices appear in the notes; which exact price was agreed?');
    } else if (anyTentative) {
      addUnresolved(
        'amountCents',
        'missing',
        'The USD figure is phrased as a budget, estimate, or ceiling rather than an agreed price; what is the confirmed agreed USD amount?',
      );
    } else {
      try {
        const parsedCents: number = parseUsdCents(firstIso.amountText, 'USD');
        amountCents = parsedCents;
        evidence.push({
          field: 'amountCents',
          clauseIndex: null,
          excerpt: firstIso.amountText,
          start: firstIso.amountStart,
          end: firstIso.amountEnd,
        });
      } catch {
        addUnresolved(
          'amountCents',
          'unsupported',
          'The stated USD amount exceeds supported bounds or two-decimal precision; confirm the exact agreed USD price.',
        );
      }
    }
  } else {
    addUnresolved('currency', 'missing', 'No explicit ISO currency code was found; confirm that the agreement is in USD.');
    addUnresolved('amountCents', 'missing', 'What is the confirmed agreed USD price for this project?');
  }

  // 5. Payment terms detection (deposits, milestones, percentages, taxes, discounts, net terms)
  const detectedPaymentCues = new Set<string>();
  PAYMENT_TERMS_RE.lastIndex = 0;
  let ptExec: RegExpExecArray | null = PAYMENT_TERMS_RE.exec(notes);
  while (ptExec !== null) {
    detectedPaymentCues.add(ptExec[0].toLowerCase().replace(/\s+/g, ' '));
    ptExec = PAYMENT_TERMS_RE.exec(notes);
  }
  if (detectedPaymentCues.size > 0) {
    const summaryCues: string = [...detectedPaymentCues].slice(0, 6).join(', ');
    addUnresolved(
      'paymentTerms',
      'unsupported',
      `Custom payment terms were detected (${summaryCues}); review and confirm deposits, milestones, taxes, discounts, or net terms manually.`,
    );
  }

  // 6. Bulleted or numbered scope/exclusion clauses (min 5, max 500 chars, max 12 clauses)
  const clauses: string[] = [];
  for (const line of lines) {
    if (clauses.length >= BRIEF_HEURISTIC_MAX_CLAUSES) break;
    const marker = BULLET_OR_NUMBER_RE.exec(line.text);
    if (!marker) continue;
    const contentStart: number = line.start + marker[0].length;
    const span = trimmedSpan(notes, contentStart, line.end);
    if (!span) continue;
    if (META_LABEL_RE.test(span.value)) continue;
    if (span.value.length < 5 || span.value.length > 500) continue;
    const clauseIndex: number = clauses.length;
    clauses.push(span.value);
    evidence.push({
      field: 'clause',
      clauseIndex,
      excerpt: span.value,
      start: span.start,
      end: span.end,
    });
  }

  if (clauses.length < 2) {
    addUnresolved(
      'scope',
      'missing',
      'Fewer than two concrete bulleted or numbered scope clauses were extracted; confirm all deliverables and exclusions.',
    );
  }

  const candidate: BriefCandidate = validateBriefCandidate(
    {
      title,
      suggestedTitle: false,
      clientName,
      clientEmail,
      amountCents,
      currency,
      clauses,
      evidence,
      unresolved,
    },
    notes,
  );

  return {
    source: 'heuristic',
    advisoryOnly: true,
    disclaimer: BRIEF_HEURISTIC_DISCLAIMER,
    candidate,
  };
}
