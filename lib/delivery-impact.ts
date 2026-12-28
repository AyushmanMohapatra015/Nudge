import { z } from 'zod';
import type { Proposal } from './domain';
import {
  computeFinishDate,
  countWorkingDaysBetween,
  deliveryCalendarSchema,
  deliverySnapshotSchema,
  isWorkingDate,
  nextWorkingDate,
  type DeliveryCalendar,
  type DeliverySnapshot,
  type DeliveryTask,
} from './delivery-plan';

const DAY = 86_400_000;
const SIMULATED_TASK_ID = 'simulated:extra';
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const localSimKeySchema = z.string().regex(/^sim:[A-Za-z0-9_-]{1,32}$/);
const newStageKeyPattern = /^new:[A-Za-z0-9_-]{1,40}$/;
const batchNodeRefSchema = z.union([z.string().uuid(), localSimKeySchema]);
const plainLabel = z.string().trim().min(3).max(120).refine(value => !/[<>\u0000-\u001f\u007f]|(?:https?:\/\/|www\.)/i.test(value));
const uniqueIds = (values: readonly string[]) => new Set(values).size === values.length;

export const DELIVERY_IMPACT_NOTICE =
  'Internal delivery simulation only. Does not mutate workspace or delivery plan, and is not a client commitment or invoice deadline.';

const extendTaskSchema = z.object({
  mode: z.literal('extendTask'),
  targetTaskId: z.string().uuid(),
  addedWorkingDays: z.number().int().min(1).max(120),
}).strict();

const addTaskSchema = z.object({
  mode: z.literal('addTask'),
  label: plainLabel,
  addedWorkingDays: z.number().int().min(1).max(120),
  predecessorTaskIds: z.array(z.string().uuid()).max(20).refine(uniqueIds).default([]),
  successorTaskIds: z.array(z.string().uuid()).max(20).refine(uniqueIds).default([]),
  startDate: z.string().regex(datePattern).optional(),
}).strict();

const batchAddTaskSchema = z.object({
  mode: z.literal('addTask'),
  localKey: localSimKeySchema.optional(),
  label: plainLabel,
  addedWorkingDays: z.number().int().min(1).max(120),
  predecessorTaskIds: z.array(batchNodeRefSchema).max(20).refine(uniqueIds).default([]),
  successorTaskIds: z.array(batchNodeRefSchema).max(20).refine(uniqueIds).default([]),
  startDate: z.string().regex(datePattern).optional(),
}).strict();

export const batchImpactItemSchema = z.discriminatedUnion('mode', [
  extendTaskSchema,
  batchAddTaskSchema,
]);
export type BatchImpactItem = z.infer<typeof batchImpactItemSchema>;

export const simulateImpactScenarioSchema = z.discriminatedUnion('mode', [
  extendTaskSchema,
  addTaskSchema,
  z.object({
    mode: z.literal('batch'),
    items: z.array(batchImpactItemSchema).min(1).max(5),
  }).strict(),
]);
export type SimulateImpactScenario = z.infer<typeof simulateImpactScenarioSchema>;

export type BaselineTaskSlack = {
  id: string;
  label: string;
  kind: DeliveryTask['kind'];
  duration: number;
  startDate: string;
  endDateExclusive: string;
  slackWorkingDays: number;
  onCriticalPath: boolean;
};

export type AffectedTask = {
  id: string;
  label: string;
  kind: DeliveryTask['kind'];
  beforeStartDate: string;
  afterStartDate: string;
  beforeEndDateExclusive: string;
  afterEndDateExclusive: string;
  startSlipWorkingDays: number;
  endSlipWorkingDays: number;
};

export type SimulatedExtraTask = {
  id: string;
  label: string;
  kind: 'extra';
  duration: number;
  startDate: string;
  endDateExclusive: string;
  predecessorTaskIds: string[];
  successorTaskIds: string[];
};

export type PromiseStatus = {
  promiseDate: string | null;
  status: 'no-promise-date' | 'within-promise-date' | 'exceeds-promise-date';
  calendarDayDelta: number | null;
  workingDayDelta: number | null;
  note: string;
};

export type DeliveryImpactSimulation = {
  advisoryOnly: true;
  notice: typeof DELIVERY_IMPACT_NOTICE;
  scenario: SimulateImpactScenario;
  beforeFinishDateExclusive: string;
  afterFinishDateExclusive: string;
  finishSlipWorkingDays: number;
  finishSlipCalendarDays: number;
  baselineTasks: BaselineTaskSlack[];
  affectedTasks: AffectedTask[];
  affectedMilestoneCount: number;
  simulatedTask: SimulatedExtraTask | null;
  simulatedTasks: SimulatedExtraTask[];
  promiseStatus: PromiseStatus;
};

export type StageCandidateDraft = {
  calendar: DeliveryCalendar;
  candidate: {
    tasks: Array<Omit<DeliveryTask, 'id'> & { key: string }>;
    dependencies: Array<{ predecessorKey: string; successorKey: string; type: 'finish-to-start' }>;
  };
};

export class DeliveryImpactError extends Error {
  constructor(message: string) { super(message); }
}

const ordinal = (date: string) => Date.parse(`${date}T00:00:00.000Z`) / DAY;

type ScheduledTask = DeliveryTask & { startDate: string; endDateExclusive: string };

function topologicalOrder(nodeIds: string[], edges: Array<{ predecessorId: string; successorId: string }>): string[] {
  const indegree = new Map(nodeIds.map(id => [id, 0]));
  const successors = new Map(nodeIds.map(id => [id, [] as string[]]));
  for (const edge of edges) {
    if (!indegree.has(edge.predecessorId) || !indegree.has(edge.successorId)) continue;
    successors.get(edge.predecessorId)!.push(edge.successorId);
    indegree.set(edge.successorId, indegree.get(edge.successorId)! + 1);
  }
  const queue = nodeIds.filter(id => indegree.get(id) === 0);
  const order: string[] = [];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    order.push(id);
    for (const next of successors.get(id)!) {
      const remaining = indegree.get(next)! - 1;
      indegree.set(next, remaining);
      if (remaining === 0) queue.push(next);
    }
  }
  if (order.length !== nodeIds.length) {
    throw new DeliveryImpactError('Simulated dependencies would introduce a cycle.');
  }
  return order;
}

function comparePromiseDate(calendar: DeliveryCalendar, afterFinishDateExclusive: string, promiseDate?: string): PromiseStatus {
  if (!promiseDate) {
    return {
      promiseDate: null,
      status: 'no-promise-date',
      calendarDayDelta: null,
      workingDayDelta: null,
      note: 'No payment promise date is recorded. Internal delivery estimates are separate from client commitments and invoice dates.',
    };
  }
  const calendarDayDelta = ordinal(afterFinishDateExclusive) - ordinal(promiseDate);
  const workingDayDelta = countWorkingDaysBetween(calendar, promiseDate, afterFinishDateExclusive);
  if (afterFinishDateExclusive <= promiseDate) {
    return {
      promiseDate,
      status: 'within-promise-date',
      calendarDayDelta,
      workingDayDelta,
      note: 'Simulated exclusive finish is on or before the recorded payment promise date. Internal estimate only; not a client commitment or invoice deadline.',
    };
  }
  return {
    promiseDate,
    status: 'exceeds-promise-date',
    calendarDayDelta,
    workingDayDelta,
    note: 'Simulated exclusive finish extends past the recorded payment promise date. Internal estimate only; not a client commitment or invoice deadline.',
  };
}

function validateWorkingStartDate(calendar: DeliveryCalendar, startDate?: string, fallback?: string): string {
  if (!startDate) return fallback!;
  try {
    if (!isWorkingDate(calendar, startDate)) {
      throw new DeliveryImpactError('Simulated start date must be a working date on the delivery calendar.');
    }
  } catch (error) {
    if (error instanceof DeliveryImpactError) throw error;
    throw new DeliveryImpactError('Simulated start date is invalid or outside the supported date range.');
  }
  return startDate;
}

/** Deterministic, read-only what-if delivery impact simulator. No store writes or I/O. */
export function simulateDeliveryImpact(
  calendarInput: DeliveryCalendar,
  snapshotInput: DeliverySnapshot,
  scenarioInput: SimulateImpactScenario,
  promiseDate?: string,
): DeliveryImpactSimulation {
  const calendar = deliveryCalendarSchema.parse(calendarInput);
  const snapshot = deliverySnapshotSchema.parse(snapshotInput);
  const scenario = simulateImpactScenarioSchema.parse(scenarioInput);

  const scheduled = snapshot.tasks.filter(
    (task): task is ScheduledTask => task.startDate !== null && task.endDateExclusive !== null,
  );
  if (!scheduled.length) {
    throw new DeliveryImpactError('Delivery plan must have at least one scheduled task before simulating impact.');
  }
  const taskMap = new Map(scheduled.map(task => [task.id, task]));
  const scheduledIds = scheduled.map(task => task.id);
  const baseEdges = snapshot.dependencies.filter(
    edge => taskMap.has(edge.predecessorId) && taskMap.has(edge.successorId),
  );
  const baseOrder = topologicalOrder(scheduledIds, baseEdges);

  const beforeFinishDateExclusive = scheduled.map(task => task.endDateExclusive).sort().at(-1)!;
  const earliestStartDate = scheduled.map(task => task.startDate).sort()[0];

  // Map dates into working-day index space relative to earliestStartDate for exact CPM slack.
  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  for (const task of scheduled) {
    const startIdx = countWorkingDaysBetween(calendar, earliestStartDate, task.startDate);
    es.set(task.id, startIdx);
    ef.set(task.id, startIdx + task.duration);
  }
  const projectFinishIdx = countWorkingDaysBetween(calendar, earliestStartDate, beforeFinishDateExclusive);
  const baseSucc = new Map(scheduledIds.map(id => [id, [] as string[]]));
  for (const edge of baseEdges) baseSucc.get(edge.predecessorId)!.push(edge.successorId);

  const lf = new Map<string, number>();
  const ls = new Map<string, number>();
  for (let i = baseOrder.length - 1; i >= 0; i--) {
    const id = baseOrder[i];
    const task = taskMap.get(id)!;
    const succs = baseSucc.get(id)!;
    const lateFinish = succs.length
      ? Math.min(projectFinishIdx, ...succs.map(succId => ls.get(succId)!))
      : projectFinishIdx;
    lf.set(id, lateFinish);
    ls.set(id, lateFinish - task.duration);
  }

  const baselineTasks: BaselineTaskSlack[] = scheduled.map(task => {
    const slackWorkingDays = Math.max(0, lf.get(task.id)! - ef.get(task.id)!);
    return {
      id: task.id,
      label: task.label,
      kind: task.kind,
      duration: task.duration,
      startDate: task.startDate,
      endDateExclusive: task.endDateExclusive,
      slackWorkingDays,
      onCriticalPath: slackWorkingDays === 0,
    };
  });

  // Build simulation graph and forward-pass schedules.
  const simNodes = new Map<string, { duration: number; baseStart: string }>();
  for (const task of scheduled) {
    simNodes.set(task.id, { duration: task.duration, baseStart: task.startDate });
  }
  const simEdges = [...baseEdges];
  const simulatedTaskMetas: Array<{
    id: string;
    label: string;
    duration: number;
    predecessorTaskIds: string[];
    successorTaskIds: string[];
  }> = [];

  const applyExtend = (targetTaskId: string, addedWorkingDays: number) => {
    const target = taskMap.get(targetTaskId);
    if (!target) {
      throw new DeliveryImpactError('Target task does not exist or is unscheduled in the committed delivery plan.');
    }
    if (target.kind === 'milestone') {
      throw new DeliveryImpactError('Milestones have zero duration and cannot be extended; add a hypothetical task instead.');
    }
    const existing = simNodes.get(target.id)!;
    simNodes.set(target.id, { duration: existing.duration + addedWorkingDays, baseStart: existing.baseStart });
  };

  if (scenario.mode === 'extendTask') {
    applyExtend(scenario.targetTaskId, scenario.addedWorkingDays);
  } else if (scenario.mode === 'addTask') {
    for (const predId of scenario.predecessorTaskIds) {
      if (!taskMap.has(predId)) {
        throw new DeliveryImpactError('Predecessor task does not exist or is unscheduled in the committed delivery plan.');
      }
    }
    for (const succId of scenario.successorTaskIds) {
      if (!taskMap.has(succId)) {
        throw new DeliveryImpactError('Successor task does not exist or is unscheduled in the committed delivery plan.');
      }
    }
    const predSet = new Set(scenario.predecessorTaskIds);
    if (scenario.successorTaskIds.some(id => predSet.has(id))) {
      throw new DeliveryImpactError('Simulated task cannot list the same task as both predecessor and successor.');
    }
    const baseStart = validateWorkingStartDate(calendar, scenario.startDate, earliestStartDate);
    simNodes.set(SIMULATED_TASK_ID, { duration: scenario.addedWorkingDays, baseStart });
    for (const predId of scenario.predecessorTaskIds) {
      simEdges.push({ predecessorId: predId, successorId: SIMULATED_TASK_ID, type: 'finish-to-start' });
    }
    for (const succId of scenario.successorTaskIds) {
      simEdges.push({ predecessorId: SIMULATED_TASK_ID, successorId: succId, type: 'finish-to-start' });
    }
    simulatedTaskMetas.push({
      id: SIMULATED_TASK_ID,
      label: scenario.label,
      duration: scenario.addedWorkingDays,
      predecessorTaskIds: [...scenario.predecessorTaskIds],
      successorTaskIds: [...scenario.successorTaskIds],
    });
  } else {
    // First pass: register all batch nodes and validate unique local keys.
    const batchAddIds = new Set<string>();
    const pendingAdds: Array<{ id: string; item: Extract<BatchImpactItem, { mode: 'addTask' }> }> = [];
    scenario.items.forEach((item, index) => {
      if (item.mode === 'extendTask') {
        applyExtend(item.targetTaskId, item.addedWorkingDays);
        return;
      }
      const id = item.localKey || `${SIMULATED_TASK_ID}-${index + 1}`;
      if (batchAddIds.has(id) || simNodes.has(id)) {
        throw new DeliveryImpactError('Batch simulated task keys must be unique.');
      }
      batchAddIds.add(id);
      const baseStart = validateWorkingStartDate(calendar, item.startDate, earliestStartDate);
      simNodes.set(id, { duration: item.addedWorkingDays, baseStart });
      pendingAdds.push({ id, item });
    });

    // Second pass: validate and wire batch dependencies (allowing links to existing tasks or sibling batch localKeys).
    for (const { id, item } of pendingAdds) {
      for (const predId of item.predecessorTaskIds) {
        if (!taskMap.has(predId) && !batchAddIds.has(predId)) {
          throw new DeliveryImpactError('Predecessor task does not exist or is unscheduled in the committed delivery plan.');
        }
        if (predId === id) {
          throw new DeliveryImpactError('Simulated task cannot depend on itself.');
        }
      }
      for (const succId of item.successorTaskIds) {
        if (!taskMap.has(succId) && !batchAddIds.has(succId)) {
          throw new DeliveryImpactError('Successor task does not exist or is unscheduled in the committed delivery plan.');
        }
        if (succId === id) {
          throw new DeliveryImpactError('Simulated task cannot depend on itself.');
        }
      }
      const predSet = new Set(item.predecessorTaskIds);
      if (item.successorTaskIds.some(succId => predSet.has(succId))) {
        throw new DeliveryImpactError('Simulated task cannot list the same task as both predecessor and successor.');
      }
      for (const predId of item.predecessorTaskIds) {
        simEdges.push({ predecessorId: predId, successorId: id, type: 'finish-to-start' });
      }
      for (const succId of item.successorTaskIds) {
        simEdges.push({ predecessorId: id, successorId: succId, type: 'finish-to-start' });
      }
      simulatedTaskMetas.push({
        id,
        label: item.label,
        duration: item.addedWorkingDays,
        predecessorTaskIds: [...item.predecessorTaskIds],
        successorTaskIds: [...item.successorTaskIds],
      });
    }
  }

  const allNodeIds = [...simNodes.keys()];
  const simOrder = topologicalOrder(allNodeIds, simEdges);
  const simPreds = new Map(allNodeIds.map(id => [id, [] as string[]]));
  for (const edge of simEdges) simPreds.get(edge.successorId)!.push(edge.predecessorId);

  const simStart = new Map<string, string>();
  const simEnd = new Map<string, string>();

  try {
    for (const id of simOrder) {
      const node = simNodes.get(id)!;
      let start = node.baseStart;
      for (const predId of simPreds.get(id)!) {
        const ready = nextWorkingDate(calendar, simEnd.get(predId)!);
        if (ready > start) start = ready;
      }
      const end = computeFinishDate(calendar, start, node.duration);
      simStart.set(id, start);
      simEnd.set(id, end);
    }
  } catch {
    throw new DeliveryImpactError('Simulated schedule exceeds the supported delivery date range.');
  }

  const afterFinishDateExclusive = [...simEnd.values()].sort().at(-1)!;
  const finishSlipWorkingDays = Math.max(0, countWorkingDaysBetween(calendar, beforeFinishDateExclusive, afterFinishDateExclusive));
  const finishSlipCalendarDays = Math.max(0, ordinal(afterFinishDateExclusive) - ordinal(beforeFinishDateExclusive));

  const affectedTasks: AffectedTask[] = scheduled
    .flatMap(task => {
      const afterStartDate = simStart.get(task.id)!;
      const afterEndDateExclusive = simEnd.get(task.id)!;
      if (afterStartDate === task.startDate && afterEndDateExclusive === task.endDateExclusive) return [];
      return [{
        id: task.id,
        label: task.label,
        kind: task.kind,
        beforeStartDate: task.startDate,
        afterStartDate,
        beforeEndDateExclusive: task.endDateExclusive,
        afterEndDateExclusive,
        startSlipWorkingDays: countWorkingDaysBetween(calendar, task.startDate, afterStartDate),
        endSlipWorkingDays: countWorkingDaysBetween(calendar, task.endDateExclusive, afterEndDateExclusive),
      }];
    })
    .sort((a, b) => a.afterStartDate.localeCompare(b.afterStartDate) || a.id.localeCompare(b.id));

  const simulatedTasks: SimulatedExtraTask[] = simulatedTaskMetas.map(meta => ({
    id: meta.id,
    label: meta.label,
    kind: 'extra',
    duration: meta.duration,
    startDate: simStart.get(meta.id)!,
    endDateExclusive: simEnd.get(meta.id)!,
    predecessorTaskIds: meta.predecessorTaskIds,
    successorTaskIds: meta.successorTaskIds,
  }));

  const simulatedTask: SimulatedExtraTask | null = scenario.mode === 'addTask' ? simulatedTasks[0] || null : null;

  return {
    advisoryOnly: true,
    notice: DELIVERY_IMPACT_NOTICE,
    scenario,
    beforeFinishDateExclusive,
    afterFinishDateExclusive,
    finishSlipWorkingDays,
    finishSlipCalendarDays,
    baselineTasks,
    affectedTasks,
    affectedMilestoneCount: affectedTasks.filter(task => task.kind === 'milestone').length,
    simulatedTask,
    simulatedTasks,
    promiseStatus: comparePromiseDate(calendar, afterFinishDateExclusive, promiseDate),
  };
}

/**
 * Pure helper translating a single simulated addTask impact result into an exact
 * stage-compatible `{ calendar, candidate: { tasks, dependencies } }` draft for a reviewed extra proposal.
 */
export function buildStageCandidateFromImpact(
  calendarInput: DeliveryCalendar,
  currentSnapshotInput: DeliverySnapshot,
  simulation: DeliveryImpactSimulation,
  proposal: Pick<Proposal, 'id' | 'status' | 'scopeReview'>,
  newKey = 'new:sim-extra',
): StageCandidateDraft {
  const calendar = deliveryCalendarSchema.parse(calendarInput);
  const currentSnapshot = deliverySnapshotSchema.parse(currentSnapshotInput);
  if (simulation.scenario.mode !== 'addTask' || !simulation.simulatedTask) {
    throw new DeliveryImpactError('Stage candidate builder requires a single simulated addTask result.');
  }
  if (!newStageKeyPattern.test(newKey)) {
    throw new DeliveryImpactError('Stage candidate task key must match new:<alphanumeric>.');
  }
  if (
    !['approved', 'accepted'].includes(proposal.status) ||
    !proposal.scopeReview ||
    proposal.scopeReview.classification !== 'additional'
  ) {
    throw new DeliveryImpactError('Stage candidate requires an approved or accepted additional-work proposal.');
  }
  if (currentSnapshot.tasks.some(task => task.proposalId === proposal.id)) {
    throw new DeliveryImpactError('This proposal is already linked to an existing delivery task.');
  }

  const affectedById = new Map(simulation.affectedTasks.map(task => [task.id, task]));
  const tasks: StageCandidateDraft['candidate']['tasks'] = currentSnapshot.tasks.map(({ id, ...task }) => {
    const moved = affectedById.get(id);
    if (!moved) return { key: id, ...task };
    return {
      key: id,
      ...task,
      startDate: moved.afterStartDate,
      endDateExclusive: moved.afterEndDateExclusive,
    };
  });

  const sim = simulation.simulatedTask;
  tasks.push({
    key: newKey,
    label: sim.label,
    kind: 'extra',
    references: [...proposal.scopeReview.references],
    proposalId: proposal.id,
    duration: sim.duration,
    startDate: sim.startDate,
    endDateExclusive: sim.endDateExclusive,
  });

  const seenEdges = new Set<string>();
  const dependencies: StageCandidateDraft['candidate']['dependencies'] = [];
  const pushEdge = (predecessorKey: string, successorKey: string) => {
    const edgeKey = `${predecessorKey}:${successorKey}`;
    if (seenEdges.has(edgeKey)) return;
    seenEdges.add(edgeKey);
    dependencies.push({ predecessorKey, successorKey, type: 'finish-to-start' });
  };

  for (const edge of currentSnapshot.dependencies) {
    pushEdge(edge.predecessorId, edge.successorId);
  }
  for (const predId of sim.predecessorTaskIds) {
    pushEdge(predId, newKey);
  }
  for (const succId of sim.successorTaskIds) {
    pushEdge(newKey, succId);
  }

  return { calendar, candidate: { tasks, dependencies } };
}
