import type { Agreement } from './domain';

export const SCOPE_HINT_DISCLAIMER =
  'Non-binding keyword hint only. Human owner review and explicit manual provenance remain required.';

export type ScopeHintCue = 'included' | 'excluded' | 'neutral';

export type ScopeHintMatchedClause = {
  id: string;
  text: string;
  cue: ScopeHintCue;
  matchedTerms: string[];
};

export type ScopeHintResult = {
  advisoryOnly: true;
  suggestedClassification: 'included' | 'additional' | 'ambiguous';
  matchedClauses: ScopeHintMatchedClause[];
  hasConflictingSignals: boolean;
  confidence: 'low' | 'medium' | 'high';
  disclaimer: typeof SCOPE_HINT_DISCLAIMER;
};

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'into', 'have', 'will',
  'are', 'was', 'were', 'been', 'being', 'please', 'add', 'need', 'want', 'would',
  'like', 'can', 'could', 'should', 'about', 'work', 'project', 'scope', 'client',
  'request', 'included', 'includes', 'including', 'excluded', 'excludes', 'excluding',
  'not', 'only', 'also', 'more', 'any', 'all', 'per', 'via', 'our', 'their', 'new',
  'make', 'just', 'some', 'extra', 'additional', 'separate', 'separately', 'outside',
  'covered', 'cost', 'fee', 'billed', 'quoted', 'charged', 'within', 'using', 'used',
]);

const EXCLUSION_CUE = /\b(?:not included|excluded|excludes|excluding|outside(?: the)? scope|out of scope|billed separately|quoted separately|charged separately|additional cost|extra cost|additional fee|extra fee|not covered|no ongoing)\b/i;
const INCLUSION_CUE = /\b(?:included|includes|including|covered|up to \d+|includes up to|consists of|comprises|within scope)\b/i;
const LIMIT_CLAUSE_CUE = /\b(?:up to \d+|up to (?:one|two|three|four|five)|\d+ (?:minor )?revisions?|\d+ rounds?|two (?:minor )?revisions?|two rounds?)\b/i;
const UNPROVEN_LIMIT_REQUEST_CUE = /\b(?:another|extra|more|again)\b/i;

function normalizeTerm(word: string): string {
  let term = word.toLowerCase();
  if (term.length > 5 && /(?:ches|shes|xes|zes)$/.test(term)) {
    term = term.slice(0, -2);
  } else if (term.length > 4 && term.endsWith('s') && !/(?:ss|us|is)$/.test(term)) {
    term = term.slice(0, -1);
  }
  return term;
}

function extractTerms(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .flatMap(raw => {
      const parts = raw.includes('-') ? [raw.replace(/-/g, ''), ...raw.split('-')] : [raw];
      return parts;
    });
  const terms = new Set<string>();
  for (const token of tokens) {
    if (token.length < 3) continue;
    const normalized = normalizeTerm(token);
    if (normalized.length < 3 || STOPWORDS.has(normalized) || STOPWORDS.has(token)) continue;
    terms.add(normalized);
  }
  return terms;
}

function classifyClauseCue(clauseText: string, matchedTerms: string[]): ScopeHintCue {
  const hasExcl = EXCLUSION_CUE.test(clauseText);
  const hasIncl = INCLUSION_CUE.test(clauseText);
  if (hasExcl && !hasIncl) return 'excluded';
  if (hasIncl && !hasExcl) return 'included';
  if (!hasExcl && !hasIncl) return 'neutral';

  // Both inclusion and exclusion cues appear in the same clause; inspect clause segments individually.
  const segments = clauseText.split(/[;.]|\b(?:but|except|however)\b/i).map(s => s.trim()).filter(Boolean);
  let matchedExcluded = false;
  let matchedIncluded = false;
  for (const segment of segments) {
    const segTerms = extractTerms(segment);
    if (!matchedTerms.some(term => segTerms.has(term))) continue;
    if (EXCLUSION_CUE.test(segment)) matchedExcluded = true;
    else if (INCLUSION_CUE.test(segment)) matchedIncluded = true;
  }
  if (matchedExcluded && !matchedIncluded) return 'excluded';
  if (matchedIncluded && !matchedExcluded) return 'included';
  return 'neutral';
}

/**
 * Deterministic, zero-AI, clause-by-clause scope hint helper.
 * Never concatenates clauses across boundaries and always yields 'ambiguous' on conflict.
 */
export function analyzeScopeHints(request: string, agreement: Pick<Agreement, 'clauses'>): ScopeHintResult {
  const requestTerms = extractTerms(request);
  const matchedClauses: ScopeHintMatchedClause[] = [];
  let hasLimitAmbiguity = false;

  for (const clause of agreement.clauses) {
    const clauseTerms = extractTerms(clause.text);
    const matchedTerms = [...requestTerms].filter(term => clauseTerms.has(term)).sort();
    if (!matchedTerms.length) continue;

    if (LIMIT_CLAUSE_CUE.test(clause.text) && UNPROVEN_LIMIT_REQUEST_CUE.test(request)) {
      hasLimitAmbiguity = true;
    }

    const cue = classifyClauseCue(clause.text, matchedTerms);
    matchedClauses.push({
      id: clause.id,
      text: clause.text,
      cue,
      matchedTerms,
    });
  }

  const excludedMatches = matchedClauses.filter(c => c.cue === 'excluded');
  const includedMatches = matchedClauses.filter(c => c.cue === 'included');
  const hasConflictingSignals = excludedMatches.length > 0 && includedMatches.length > 0;

  let suggestedClassification: ScopeHintResult['suggestedClassification'] = 'ambiguous';
  let confidence: ScopeHintResult['confidence'] = 'low';

  if (matchedClauses.length > 0 && !hasConflictingSignals && !hasLimitAmbiguity) {
    if (excludedMatches.length > 0) {
      suggestedClassification = 'additional';
      const termCount = new Set(excludedMatches.flatMap(c => c.matchedTerms)).size;
      confidence = termCount >= 2 ? 'high' : 'medium';
    } else if (includedMatches.length > 0) {
      suggestedClassification = 'included';
      const termCount = new Set(includedMatches.flatMap(c => c.matchedTerms)).size;
      confidence = termCount >= 2 ? 'high' : 'medium';
    }
  }

  return {
    advisoryOnly: true,
    suggestedClassification,
    matchedClauses,
    hasConflictingSignals,
    confidence,
    disclaimer: SCOPE_HINT_DISCLAIMER,
  };
}
