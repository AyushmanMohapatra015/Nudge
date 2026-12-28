import type { Agreement } from './domain';

export const SOW_RED_FLAG_DISCLAIMER =
  'Advisory pre-send risk scan only. Not legal advice; human owner review remains required before sending or approving any agreement.';

export type SowRedFlagCode =
  | 'missing_exclusions'
  | 'missing_revision_cap'
  | 'open_ended_language'
  | 'missing_acceptance_criteria'
  | 'missing_timeline_or_milestone'
  | 'unbounded_support';

export type SowRedFlagSeverity = 'info' | 'warning' | 'critical';
export type SowRedFlagRiskLevel = 'low' | 'medium' | 'high';

export type SowRedFlagFinding = {
  code: SowRedFlagCode;
  severity: SowRedFlagSeverity;
  clauseId: string | null;
  matchedTerm: string | null;
  title: string;
  explanation: string;
  suggestedGuardrail: string;
};

export type SowRedFlagReport = {
  advisoryOnly: true;
  riskLevel: SowRedFlagRiskLevel;
  score: number;
  findings: SowRedFlagFinding[];
  passedChecks: string[];
  disclaimer: string;
};

const EXCLUSION_RE = /\b(?:exclud(?:ed|es|ing)|not[ \t]+included|out[ \t]+of[ \t]+scope|outside(?:[ \t]+the)?[ \t]+scope|not[ \t]+covered|billed[ \t]+separately|quoted[ \t]+separately|charged[ \t]+separately|does[ \t]+not[ \t]+include|no[ \t]+ongoing)\b/i;

const UNLIMITED_REVISION_RE = /\b(?:unlimited[ \t]+(?:minor[ \t]+|major[ \t]+)?(?:revisions?|rounds?|edits?|changes?|iterations?)|(?:revisions?|rounds?)[ \t]+(?:are[ \t]+)?unlimited)\b/i;

const REVISION_CAP_RE = /\b(?:up[ \t]+to[ \t]+(?:\d+|one|two|three|four|five)|(?:\d+|one|two|three|four|five)[ \t]+(?:minor[ \t]+|major[ \t]+)?(?:revisions?|rounds?|iterations?)|revisions?[ \t]+(?:cap|capped|limit|limited)|no[ \t]+revisions?[ \t]+included)\b/i;

const TIMELINE_RE = /\b(?:deadline|delivery|deliver(?:ed|y)?[ \t]+(?:by|within|in)|timeline|schedule|milestones?|business[ \t]+days?|working[ \t]+days?|calendar[ \t]+days?|weeks?|launch[ \t]+date|due[ \t]+date)\b/i;

const SUPPORT_MENTION_RE = /\b(?:support|maintenance|bugs?|bug[ \t]*fix(?:es|ing)?)\b/i;

const SUPPORT_WINDOW_CAP_RE = /\b(?:\d+[ \t]*(?:days?|business[ \t]+days?|working[ \t]+days?|weeks?|months?|hours?)|(?:one|two|three|four|seven|fourteen|thirty)[ \t]+(?:days?|weeks?|months?|hours?)|up[ \t]+to[ \t]+\d+[ \t]+(?:days?|weeks?|months?|hours?)|warranty[ \t]+window|support[ \t]+window|for[ \t]+a[ \t]+period[ \t]+of)\b/i;

const OPEN_ENDED_PATTERNS: ReadonlyArray<{ term: string; pattern: RegExp; critical?: boolean }> = [
  { term: 'unlimited', pattern: /\bunlimited\b/i, critical: true },
  { term: 'as needed', pattern: /\bas[ \t]+needed\b/i },
  { term: 'asap', pattern: /\basap\b/i },
  { term: 'etc.', pattern: /\betc\.?(?=$|[\s,;.)\]])/i },
  { term: 'various', pattern: /\bvarious\b/i },
  { term: 'polish', pattern: /\bpolish(?:ing)?\b/i },
  { term: 'tweak', pattern: /\btweaks?\b/i },
  { term: 'misc', pattern: /\bmisc(?:ellaneous)?\.?\b/i },
  { term: 'similar', pattern: /\bsimilar\b/i },
  { term: 'ongoing', pattern: /\bongoing\b/i },
];

const NO_ONGOING_EXCLUSION_RE = /\bno[ \t]+ongoing\b/i;

function severityWeight(severity: SowRedFlagSeverity): number {
  if (severity === 'critical') return 30;
  if (severity === 'warning') return 15;
  return 5;
}

/**
 * Deterministic pre-send SOW red-flag scanner.
 * Advisory only; never mutates the supplied Agreement or its clauses.
 */
export function scanSowRedFlags(agreement: Agreement): SowRedFlagReport {
  const findings: SowRedFlagFinding[] = [];
  const passedChecks: string[] = [];
  const clauses = agreement.clauses;

  // 1. Missing exclusions
  const hasExclusion: boolean = clauses.some(clause => EXCLUSION_RE.test(clause.text));
  if (!hasExclusion) {
    findings.push({
      code: 'missing_exclusions',
      severity: 'warning',
      clauseId: null,
      matchedTerm: null,
      title: 'No explicit out-of-scope exclusions',
      explanation: 'None of the agreement clauses state what is excluded or billed separately, leaving boundary disputes open.',
      suggestedGuardrail: 'Add a dedicated clause listing key exclusions (e.g., third-party integrations, copywriting, or ongoing maintenance) as out of scope.',
    });
  } else {
    passedChecks.push('exclusions_defined');
  }

  // 2. Missing or unlimited revision cap
  let foundUnlimitedRevision: boolean = false;
  for (const clause of clauses) {
    const match = UNLIMITED_REVISION_RE.exec(clause.text);
    if (match) {
      foundUnlimitedRevision = true;
      findings.push({
        code: 'missing_revision_cap',
        severity: 'critical',
        clauseId: clause.id,
        matchedTerm: match[0],
        title: 'Unlimited revisions promised',
        explanation: `Clause ${clause.id} promises "${match[0]}", creating uncapped rework exposure.`,
        suggestedGuardrail: 'Replace unlimited revisions with a fixed count (e.g., "Includes up to 2 consolidated revision rounds; additional rounds billed separately").',
      });
    }
  }

  if (!foundUnlimitedRevision) {
    const hasRevisionCap: boolean = clauses.some(clause => REVISION_CAP_RE.test(clause.text));
    if (!hasRevisionCap) {
      findings.push({
        code: 'missing_revision_cap',
        severity: 'warning',
        clauseId: null,
        matchedTerm: null,
        title: 'No revision limit specified',
        explanation: 'No clause specifies how many revision rounds are included in the fixed fee.',
        suggestedGuardrail: 'Add a clause capping included revisions (e.g., "Includes up to 2 rounds of minor revisions").',
      });
    } else {
      passedChecks.push('revision_cap_defined');
    }
  }

  // 3. Open-ended / vague scope-creep language
  let foundOpenEnded: boolean = false;
  for (const clause of clauses) {
    for (const entry of OPEN_ENDED_PATTERNS) {
      if (entry.term === 'ongoing' && NO_ONGOING_EXCLUSION_RE.test(clause.text)) {
        continue;
      }
      const match = entry.pattern.exec(clause.text);
      if (!match) continue;
      foundOpenEnded = true;
      findings.push({
        code: 'open_ended_language',
        severity: entry.critical ? 'critical' : 'warning',
        clauseId: clause.id,
        matchedTerm: match[0],
        title: `Open-ended scope term ("${match[0]}")`,
        explanation: `Clause ${clause.id} contains vague or open-ended wording ("${match[0]}") that can invite unpriced scope creep.`,
        suggestedGuardrail: 'Replace vague terms with an exhaustive list of concrete deliverables, counts, and clear acceptance criteria.',
      });
    }
  }
  if (!foundOpenEnded) {
    passedChecks.push('no_open_ended_language');
  }

  // 4. Missing acceptance criteria / thin clause detail
  let foundThinClause: boolean = false;
  if (clauses.length < 3) {
    foundThinClause = true;
    findings.push({
      code: 'missing_acceptance_criteria',
      severity: 'warning',
      clauseId: null,
      matchedTerm: null,
      title: 'Few scope clauses (< 3)',
      explanation: `The agreement only has ${clauses.length} clause(s), which rarely covers deliverables, revisions, timeline, and exclusions adequately.`,
      suggestedGuardrail: 'Expand the scope to at least 3 concrete clauses covering deliverables, acceptance criteria, revisions, and exclusions.',
    });
  }
  for (const clause of clauses) {
    if (clause.text.trim().length < 20) {
      foundThinClause = true;
      findings.push({
        code: 'missing_acceptance_criteria',
        severity: 'warning',
        clauseId: clause.id,
        matchedTerm: null,
        title: 'Ultra-short scope clause (< 20 characters)',
        explanation: `Clause ${clause.id} is shorter than 20 characters and lacks verifiable deliverable or acceptance detail.`,
        suggestedGuardrail: 'Rewrite the clause with specific outputs, quantities, and measurable completion criteria.',
      });
    }
  }
  if (!foundThinClause) {
    passedChecks.push('acceptance_criteria_detail');
  }

  // 5. Missing timeline or milestone
  const hasTimeline: boolean = clauses.some(clause => TIMELINE_RE.test(clause.text));
  if (!hasTimeline) {
    findings.push({
      code: 'missing_timeline_or_milestone',
      severity: 'warning',
      clauseId: null,
      matchedTerm: null,
      title: 'No timeline or delivery milestone',
      explanation: 'No clause mentions a delivery timeline, deadline, milestone, or business-day turnaround.',
      suggestedGuardrail: 'Add a timeline clause stating target delivery dates or business-day turnaround tied to client feedback.',
    });
  } else {
    passedChecks.push('timeline_or_milestone_defined');
  }

  // 6. Unbounded support / maintenance / bug fixes
  let foundUnboundedSupport: boolean = false;
  for (const clause of clauses) {
    const supportMatch = SUPPORT_MENTION_RE.exec(clause.text);
    if (!supportMatch) continue;
    if (EXCLUSION_RE.test(clause.text)) continue;
    if (SUPPORT_WINDOW_CAP_RE.test(clause.text)) continue;
    foundUnboundedSupport = true;
    findings.push({
      code: 'unbounded_support',
      severity: 'warning',
      clauseId: clause.id,
      matchedTerm: supportMatch[0],
      title: `Unbounded support or maintenance ("${supportMatch[0]}")`,
      explanation: `Clause ${clause.id} references "${supportMatch[0]}" without a fixed duration or post-launch window.`,
      suggestedGuardrail: 'Bound post-launch support to a fixed window (e.g., "Includes 14 business days of bug fixes after launch; ongoing support billed separately").',
    });
  }
  if (!foundUnboundedSupport) {
    passedChecks.push('support_bounded');
  }

  let rawScore: number = 0;
  let hasCritical: boolean = false;
  for (const finding of findings) {
    rawScore += severityWeight(finding.severity);
    if (finding.severity === 'critical') hasCritical = true;
  }
  const score: number = Math.min(100, rawScore);
  const riskLevel: SowRedFlagRiskLevel =
    hasCritical || score >= 50 ? 'high' : score >= 20 ? 'medium' : 'low';

  return {
    advisoryOnly: true,
    riskLevel,
    score,
    findings,
    passedChecks,
    disclaimer: SOW_RED_FLAG_DISCLAIMER,
  };
}
