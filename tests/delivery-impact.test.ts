import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/delivery-plan/route';
import { buildStageCandidateFromImpact, DELIVERY_IMPACT_NOTICE, simulateDeliveryImpact } from '../lib/delivery-impact';
import { executeDeliveryCommand } from '../lib/delivery-plan-actions';
import type { DeliveryCalendar, DeliverySnapshot } from '../lib/delivery-plan';
import type { Workspace } from '../lib/domain';
import { db, read } from '../lib/store';
import { sessionToken } from '../lib/auth';

const TASK_A = '11111111-1111-4111-8111-111111111111';
const TASK_B = '22222222-2222-4222-8222-222222222222';
const MILESTONE_M = '33333333-3333-4333-8333-333333333333';

const holidayCalendar: DeliveryCalendar = {
  timezone: 'Asia/Kolkata',
  weekdays: [1, 2, 3, 4, 5],
  holidays: ['2026-10-19'], // Monday holiday
};

// Task A: Fri Oct 16 (1) + Tue Oct 20 (2) -> endExclusive Wed Oct 21
// Milestone M (after A): Wed Oct 21 -> endExclusive Wed Oct 21
// Task B (critical path, 8 working days): Fri Oct 16, Tue 20..Fri 23, Mon 26..Wed 28 -> endExclusive Thu Oct 29
// Slack on A and M = 6 working days (Wed 21, Thu 22, Fri 23, Mon 26, Tue 27, Wed 28)
const baseSnapshot: DeliverySnapshot = {
  tasks: [
    {
      id: TASK_A,
      label: 'Design prototype',
      kind: 'base',
      references: ['S1'],
      proposalId: null,
      duration: 2,
      startDate: '2026-10-16',
      endDateExclusive: '2026-10-21',
    },
    {
      id: MILESTONE_M,
      label: 'Design sign-off',
      kind: 'milestone',
      references: ['S1'],
      proposalId: null,
      duration: 0,
      startDate: '2026-10-21',
      endDateExclusive: '2026-10-21',
    },
    {
      id: TASK_B,
      label: 'Core engineering',
      kind: 'base',
      references: ['S2'],
      proposalId: null,
      duration: 8,
      startDate: '2026-10-16',
      endDateExclusive: '2026-10-29',
    },
  ],
  dependencies: [
    { predecessorId: TASK_A, successorId: MILESTONE_M, type: 'finish-to-start' },
  ],
};

test('simulateDeliveryImpact absorbs added days within slack with zero overall finish slip', () => {
  const result = simulateDeliveryImpact(
    holidayCalendar,
    baseSnapshot,
    { mode: 'extendTask', targetTaskId: TASK_A, addedWorkingDays: 5 },
    '2026-10-30',
  );

  assert.equal(result.advisoryOnly, true);
  assert.equal(result.notice, DELIVERY_IMPACT_NOTICE);
  assert.equal(result.beforeFinishDateExclusive, '2026-10-29');
  assert.equal(result.afterFinishDateExclusive, '2026-10-29');
  assert.equal(result.finishSlipWorkingDays, 0);
  assert.equal(result.finishSlipCalendarDays, 0);
  assert.equal(result.simulatedTask, null);

  const slackById = new Map(result.baselineTasks.map(t => [t.id, t]));
  assert.equal(slackById.get(TASK_A)?.slackWorkingDays, 6);
  assert.equal(slackById.get(TASK_A)?.onCriticalPath, false);
  assert.equal(slackById.get(MILESTONE_M)?.slackWorkingDays, 6);
  assert.equal(slackById.get(TASK_B)?.slackWorkingDays, 0);
  assert.equal(slackById.get(TASK_B)?.onCriticalPath, true);

  // Task A and Milestone M both moved internally, while project finish stayed at 2026-10-29.
  assert.equal(result.affectedTasks.length, 2);
  assert.equal(result.affectedMilestoneCount, 1);
  const milestoneMove = result.affectedTasks.find(t => t.id === MILESTONE_M)!;
  assert.equal(milestoneMove.beforeStartDate, '2026-10-21');
  assert.equal(milestoneMove.afterStartDate, '2026-10-28');
  assert.equal(milestoneMove.startSlipWorkingDays, 5);
  assert.equal(result.promiseStatus.status, 'within-promise-date');
});

test('simulateDeliveryImpact computes exact slip when exceeding slack or adding hypothetical work on a holiday-spanning chain', () => {
  // Adding 8 working days between A and M exceeds 6 working days of slack by 2 working days.
  // H runs Wed 21, Thu 22, Fri 23, Mon 26, Tue 27, Wed 28, Thu 29, Fri 30 -> endExclusive Sat Oct 31.
  // Milestone M shifts to next working day Mon Nov 2 -> project finish slips from Thu Oct 29 to Mon Nov 2 (2 working days: Thu 29, Fri 30).
  const result = simulateDeliveryImpact(
    holidayCalendar,
    baseSnapshot,
    {
      mode: 'addTask',
      label: 'Custom booking workflow',
      addedWorkingDays: 8,
      predecessorTaskIds: [TASK_A],
      successorTaskIds: [MILESTONE_M],
    },
    '2026-10-30',
  );

  assert.equal(result.advisoryOnly, true);
  assert.equal(result.beforeFinishDateExclusive, '2026-10-29');
  assert.equal(result.afterFinishDateExclusive, '2026-11-02');
  assert.equal(result.finishSlipWorkingDays, 2);
  assert.equal(result.affectedMilestoneCount, 1);
  assert.equal(result.simulatedTask?.startDate, '2026-10-21');
  assert.equal(result.simulatedTask?.endDateExclusive, '2026-10-31');

  const milestoneMove = result.affectedTasks.find(t => t.id === MILESTONE_M)!;
  assert.equal(milestoneMove.beforeStartDate, '2026-10-21');
  assert.equal(milestoneMove.afterStartDate, '2026-11-02');
  assert.equal(milestoneMove.startSlipWorkingDays, 8);
  assert.equal(result.promiseStatus.status, 'exceeds-promise-date');
  assert.equal(result.promiseStatus.promiseDate, '2026-10-30');
  assert.ok((result.promiseStatus.calendarDayDelta ?? 0) > 0);
});

test('POST /api/delivery-plan simulateImpact enforces auth, origin, 404/400 validation, non-mutation, and NUDGE_AI_ENABLED=false', async () => {
  const saved = {
    mode: process.env.NUDGE_MODE,
    path: process.env.NUDGE_DB_PATH,
    admin: process.env.NUDGE_ADMIN_TOKEN,
    ai: process.env.NUDGE_AI_ENABLED,
  };
  const oldFetch = globalThis.fetch;
  let fetches = 0;
  process.env.NUDGE_MODE = 'sandbox';
  process.env.NUDGE_DB_PATH = `./data/delivery-impact-${randomUUID()}.sqlite`;
  process.env.NUDGE_ADMIN_TOKEN = 'fictional-delivery-impact-owner-secret-token';
  process.env.NUDGE_AI_ENABLED = 'false';
  globalThis.fetch = async () => { fetches++; throw Error('Network forbidden'); };

  const cookie = sessionToken();
  const origin = 'http://localhost:3000';
  const post = (body: unknown, token: string | undefined = cookie, reqOrigin = origin) =>
    POST(new NextRequest(`${origin}/api/delivery-plan`, {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: reqOrigin,
        'content-type': 'application/json',
        ...(token ? { cookie: `nudge_session=${token}` } : {}),
      },
      body: JSON.stringify(body),
    }));

  const validCommand = {
    type: 'simulateImpact',
    scenario: { mode: 'extendTask', targetTaskId: TASK_A, addedWorkingDays: 5 },
  };

  try {
    // Auth & sameOrigin checks
    assert.equal((await post(validCommand, '')).status, 401);
    assert.equal((await post(validCommand, cookie, 'https://evil.example')).status, 403);

    // 404 when workspace does not exist (and must not seed)
    assert.equal((await post(validCommand)).status, 404);
    assert.equal(db().prepare('SELECT COUNT(*) AS count FROM workspaces').get()!.count, 0);

    // Seed workspace without committed delivery plan -> 404
    const workspace: Workspace = {
      version: 3,
      mode: 'sandbox',
      clientToken: 'fictional-client-token-delivery-impact',
      agreement: {
        title: 'Marketing site',
        clientName: 'Fictional client',
        clientEmail: 'fictional@example.com',
        amountCents: 200000,
        clauses: [
          { id: 'S1', text: 'Design phase included.' },
          { id: 'S2', text: 'Core engineering included.' },
        ],
      },
      agreementStatus: 'accepted',
      agreementAcceptedAt: '2026-10-15T00:00:00.000Z',
      proposals: [],
      invoices: [],
      audit: [],
      policies: { protectedClient: false, reminderLimit: 3, cooldownDays: 7 },
      promiseDate: '2026-10-30',
    };
    db().prepare('INSERT OR REPLACE INTO workspaces VALUES (?, ?)').run('sandbox', JSON.stringify(workspace));
    assert.equal((await post(validCommand)).status, 404);

    // Add committed delivery plan
    const now = '2026-10-15T12:00:00.000Z';
    workspace.deliveryPlan = {
      schemaVersion: 1,
      revision: 1,
      calendar: holidayCalendar,
      original: { calendar: holidayCalendar, snapshot: baseSnapshot, createdAt: now, actor: 'You' },
      current: { snapshot: baseSnapshot, appliedAt: now, actor: 'You' },
    };
    db().prepare('INSERT OR REPLACE INTO workspaces VALUES (?, ?)').run('sandbox', JSON.stringify(workspace));
    const storedBefore = String(db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox')!.body);

    // Execute read-only under PRAGMA query_only=ON to prove zero SQLite mutations
    db().exec('PRAGMA query_only=ON');
    try {
      const ok = await post(validCommand);
      assert.equal(ok.status, 200);
      assert.equal(ok.headers.get('cache-control'), 'no-store');
      const body = await ok.json();
      assert.equal(body.advisoryOnly, true);
      assert.equal(body.notice, DELIVERY_IMPACT_NOTICE);
      assert.equal(body.version, 3);
      assert.equal(body.planRevision, 1);
      assert.equal(body.finishSlipWorkingDays, 0);

      // 400 on nonexistent target task
      const missingTarget = await post({
        type: 'simulateImpact',
        scenario: { mode: 'extendTask', targetTaskId: randomUUID(), addedWorkingDays: 2 },
      });
      assert.equal(missingTarget.status, 400);

      // 400 on cycle (predecessor M -> simulated -> successor A, where A -> M already exists)
      const cycle = await post({
        type: 'simulateImpact',
        scenario: {
          mode: 'addTask',
          label: 'Cyclic work',
          addedWorkingDays: 2,
          predecessorTaskIds: [MILESTONE_M],
          successorTaskIds: [TASK_A],
        },
      });
      assert.equal(cycle.status, 400);
    } finally {
      db().exec('PRAGMA query_only=OFF');
    }

    assert.equal(String(db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox')!.body), storedBefore);
    assert.equal(read().version, 3);
    assert.equal(read().deliveryPlan?.revision, 1);
    assert.equal(fetches, 0);
  } finally {
    globalThis.fetch = oldFetch;
    for (const [k, v] of Object.entries({ NUDGE_MODE: saved.mode, NUDGE_DB_PATH: saved.path, NUDGE_ADMIN_TOKEN: saved.admin, NUDGE_AI_ENABLED: saved.ai })) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('simulateDeliveryImpact batch mode computes compounding slip across chained extras and extensions', () => {
  // Extend Task A by 2 working days (A: Fri 16, Tue 20, Wed 21, Thu 22 -> endExclusive Fri Oct 23)
  // Chain sim:booking (4 working days) after A: Fri 23, Mon 26, Tue 27, Wed 28 -> endExclusive Thu Oct 29
  // Chain sim:qa (3 working days) after sim:booking and before M: Thu 29, Fri 30, Mon Nov 2 -> endExclusive Tue Nov 3
  // Milestone M shifts to Tue Nov 3 -> overall project finish slips from Thu Oct 29 to Tue Nov 3 (3 working days: Thu 29, Fri 30, Mon Nov 2)
  const result = simulateDeliveryImpact(
    holidayCalendar,
    baseSnapshot,
    {
      mode: 'batch',
      items: [
        { mode: 'extendTask', targetTaskId: TASK_A, addedWorkingDays: 2 },
        {
          mode: 'addTask',
          localKey: 'sim:booking',
          label: 'Booking flow',
          addedWorkingDays: 4,
          predecessorTaskIds: [TASK_A],
          successorTaskIds: [],
        },
        {
          mode: 'addTask',
          localKey: 'sim:qa',
          label: 'Booking QA pass',
          addedWorkingDays: 3,
          predecessorTaskIds: ['sim:booking'],
          successorTaskIds: [MILESTONE_M],
        },
      ],
    },
    '2026-10-30',
  );

  assert.equal(result.advisoryOnly, true);
  assert.equal(result.beforeFinishDateExclusive, '2026-10-29');
  assert.equal(result.afterFinishDateExclusive, '2026-11-03');
  assert.equal(result.finishSlipWorkingDays, 3);
  assert.equal(result.simulatedTask, null);
  assert.equal(result.simulatedTasks.length, 2);
  assert.equal(result.simulatedTasks[0].id, 'sim:booking');
  assert.equal(result.simulatedTasks[0].startDate, '2026-10-23');
  assert.equal(result.simulatedTasks[0].endDateExclusive, '2026-10-29');
  assert.equal(result.simulatedTasks[1].id, 'sim:qa');
  assert.equal(result.simulatedTasks[1].startDate, '2026-10-29');
  assert.equal(result.simulatedTasks[1].endDateExclusive, '2026-11-03');
  assert.equal(result.affectedMilestoneCount, 1);
  assert.equal(result.promiseStatus.status, 'exceeds-promise-date');
});

test('buildStageCandidateFromImpact produces a stage command accepted cleanly by executeDeliveryCommand', () => {
  const saved = {
    mode: process.env.NUDGE_MODE,
    path: process.env.NUDGE_DB_PATH,
    ai: process.env.NUDGE_AI_ENABLED,
  };
  process.env.NUDGE_MODE = 'sandbox';
  process.env.NUDGE_DB_PATH = `./data/delivery-stage-builder-${randomUUID()}.sqlite`;
  process.env.NUDGE_AI_ENABLED = 'false';

  try {
    const proposalId = randomUUID();
    const now = '2026-10-15T12:00:00.000Z';
    const workspace: Workspace = {
      version: 4,
      mode: 'sandbox',
      clientToken: 'fictional-client-token-stage-builder',
      agreement: {
        title: 'Marketing site',
        clientName: 'Fictional client',
        clientEmail: 'fictional@example.com',
        amountCents: 200000,
        clauses: [
          { id: 'S1', text: 'Design phase included.' },
          { id: 'S2', text: 'Core engineering included; booking excluded.' },
        ],
      },
      agreementStatus: 'accepted',
      agreementAcceptedAt: now,
      proposals: [
        {
          id: proposalId,
          origin: 'manual',
          manualSubmissionKey: 'manual-booking-key-1',
          request: 'Add a custom booking page with time slots.',
          amountCents: 50000,
          deliverables: ['Custom booking page'],
          status: 'accepted',
          approvedAt: now,
          acceptedAt: now,
          scopeReview: {
            id: randomUUID(),
            classification: 'additional',
            rationale: 'Booking is excluded under S2 and approved separately.',
            references: ['S2'],
            clarification: '',
            deliverables: ['Custom booking page'],
            reviewedAt: now,
            actor: 'You',
          },
        },
      ],
      invoices: [],
      audit: [],
      policies: { protectedClient: false, reminderLimit: 3, cooldownDays: 7 },
      deliveryPlan: {
        schemaVersion: 1,
        revision: 1,
        calendar: holidayCalendar,
        original: { calendar: holidayCalendar, snapshot: baseSnapshot, createdAt: now, actor: 'You' },
        current: { snapshot: baseSnapshot, appliedAt: now, actor: 'You' },
      },
    };
    db().prepare('INSERT OR REPLACE INTO workspaces VALUES (?, ?)').run('sandbox', JSON.stringify(workspace));

    // 1. Read-only simulateImpact with stageDraftProposalId returns a valid stagePreviewDraft without mutating SQLite
    const simResponse = executeDeliveryCommand({
      type: 'simulateImpact',
      scenario: {
        mode: 'addTask',
        label: 'Custom booking page',
        addedWorkingDays: 3,
        predecessorTaskIds: [TASK_A],
        successorTaskIds: [MILESTONE_M],
      },
      stageDraftProposalId: proposalId,
    }) as { stagePreviewDraft: { expectedWorkspaceVersion: number; expectedPlanRevision: number; expectedPreviewId: string | null; calendar: DeliveryCalendar; candidate: unknown } | null };

    assert.equal(read().version, 4);
    assert.ok(simResponse.stagePreviewDraft);

    // 2. Also verify direct pure helper output is accepted by stage
    const directSim = simulateDeliveryImpact(holidayCalendar, baseSnapshot, {
      mode: 'addTask',
      label: 'Custom booking page',
      addedWorkingDays: 3,
      predecessorTaskIds: [TASK_A],
      successorTaskIds: [MILESTONE_M],
    });
    const draft = buildStageCandidateFromImpact(holidayCalendar, baseSnapshot, directSim, workspace.proposals[0]);
    const staged = executeDeliveryCommand({
      type: 'stage',
      expectedWorkspaceVersion: 4,
      expectedPlanRevision: 1,
      expectedPreviewId: null,
      ...draft,
    }) as { status: string; plan: { preview?: { candidate: { snapshot: DeliverySnapshot } } } };

    assert.equal(staged.status, 'ready');
    assert.equal(staged.plan.preview?.candidate.snapshot.tasks.length, 4);
    assert.equal(read().version, 5);
  } finally {
    for (const [k, v] of Object.entries({ NUDGE_MODE: saved.mode, NUDGE_DB_PATH: saved.path, NUDGE_AI_ENABLED: saved.ai })) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
