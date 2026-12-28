'use client';

import { useMemo, useState } from 'react';
import { AlertCircle, CalendarClock, GitBranch, Table as TableIcon } from 'lucide-react';
import type {
  AffectedTask,
  BaselineTaskSlack,
  DeliveryImpactSimulation,
  SimulatedExtraTask,
} from '@/lib/delivery-impact';
import type { DeliverySnapshot } from '@/lib/delivery-plan';

export type CpmTimelineProps = {
  impact?: DeliveryImpactSimulation | null;
  snapshot?: DeliverySnapshot | null;
  title?: string;
};

type TimelineRow = {
  id: string;
  label: string;
  kind: 'base' | 'extra' | 'milestone';
  isSimulatedExtra: boolean;
  baselineStart: string;
  baselineEnd: string;
  proposedStart: string;
  proposedEnd: string;
  startSlipWorkingDays: number;
  endSlipWorkingDays: number;
  slackWorkingDays: number;
  onCriticalPath: boolean;
};

type DependencyEdge = {
  fromId: string;
  toId: string;
  isSimulated: boolean;
};

const DAY_MS: number = 86_400_000;
const LABEL_COL_WIDTH: number = 188;
const ROW_HEIGHT: number = 46;
const TOP_AXIS_HEIGHT: number = 34;
const RIGHT_PAD: number = 56;
const PX_PER_DAY: number = 22;

function toDayOrdinal(isoDate: string): number {
  return Math.floor(Date.parse(`${isoDate}T00:00:00.000Z`) / DAY_MS);
}

function formatDayDelta(days: number): string {
  if (days === 0) return '0d';
  return days > 0 ? `+${days}d` : `${days}d`;
}

function buildRows(
  impact: DeliveryImpactSimulation | null | undefined,
  snapshot: DeliverySnapshot | null | undefined,
): TimelineRow[] {
  const affectedById = new Map<string, AffectedTask>();
  if (impact) {
    for (const item of impact.affectedTasks) {
      affectedById.set(item.id, item);
    }
  }

  const rows: TimelineRow[] = [];

  if (impact && impact.baselineTasks.length > 0) {
    for (const base of impact.baselineTasks) {
      const affected: AffectedTask | undefined = affectedById.get(base.id);
      rows.push({
        id: base.id,
        label: base.label,
        kind: base.kind,
        isSimulatedExtra: false,
        baselineStart: base.startDate,
        baselineEnd: base.endDateExclusive,
        proposedStart: affected ? affected.afterStartDate : base.startDate,
        proposedEnd: affected ? affected.afterEndDateExclusive : base.endDateExclusive,
        startSlipWorkingDays: affected ? affected.startSlipWorkingDays : 0,
        endSlipWorkingDays: affected ? affected.endSlipWorkingDays : 0,
        slackWorkingDays: base.slackWorkingDays,
        onCriticalPath: base.onCriticalPath,
      });
    }
  } else if (snapshot) {
    for (const task of snapshot.tasks) {
      if (!task.startDate || !task.endDateExclusive) continue;
      rows.push({
        id: task.id,
        label: task.label,
        kind: task.kind,
        isSimulatedExtra: false,
        baselineStart: task.startDate,
        baselineEnd: task.endDateExclusive,
        proposedStart: task.startDate,
        proposedEnd: task.endDateExclusive,
        startSlipWorkingDays: 0,
        endSlipWorkingDays: 0,
        slackWorkingDays: 0,
        onCriticalPath: false,
      });
    }
  }

  if (impact) {
    const extras: SimulatedExtraTask[] =
      impact.simulatedTasks.length > 0
        ? impact.simulatedTasks
        : impact.simulatedTask
          ? [impact.simulatedTask]
          : [];
    for (const extra of extras) {
      rows.push({
        id: extra.id,
        label: extra.label,
        kind: 'extra',
        isSimulatedExtra: true,
        baselineStart: extra.startDate,
        baselineEnd: extra.endDateExclusive,
        proposedStart: extra.startDate,
        proposedEnd: extra.endDateExclusive,
        startSlipWorkingDays: 0,
        endSlipWorkingDays: 0,
        slackWorkingDays: 0,
        onCriticalPath: impact.finishSlipWorkingDays > 0,
      });
    }
  }

  return rows;
}

function buildEdges(
  impact: DeliveryImpactSimulation | null | undefined,
  snapshot: DeliverySnapshot | null | undefined,
): DependencyEdge[] {
  const edges: DependencyEdge[] = [];
  if (snapshot) {
    for (const dep of snapshot.dependencies) {
      edges.push({ fromId: dep.predecessorId, toId: dep.successorId, isSimulated: false });
    }
  }
  if (impact) {
    const extras: SimulatedExtraTask[] =
      impact.simulatedTasks.length > 0
        ? impact.simulatedTasks
        : impact.simulatedTask
          ? [impact.simulatedTask]
          : [];
    for (const extra of extras) {
      for (const pred of extra.predecessorTaskIds) {
        edges.push({ fromId: pred, toId: extra.id, isSimulated: true });
      }
      for (const succ of extra.successorTaskIds) {
        edges.push({ fromId: extra.id, toId: succ, isSimulated: true });
      }
    }
  }
  return edges;
}

export default function CpmTimeline({
  impact,
  snapshot,
  title = 'Delivery Critical-Path Timeline',
}: CpmTimelineProps) {
  const [viewMode, setViewMode] = useState<'svg' | 'table'>('svg');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const rows: TimelineRow[] = useMemo(() => buildRows(impact, snapshot), [impact, snapshot]);
  const edges: DependencyEdge[] = useMemo(() => buildEdges(impact, snapshot), [impact, snapshot]);

  const activeRow: TimelineRow | null = useMemo(() => {
    if (!rows.length) return null;
    if (selectedId) {
      const found = rows.find(row => row.id === selectedId);
      if (found) return found;
    }
    return rows[0];
  }, [rows, selectedId]);

  const range = useMemo(() => {
    if (rows.length === 0) {
      return { minDay: 0, maxDay: 1, spanDays: 1 };
    }
    let minDay: number = Number.POSITIVE_INFINITY;
    let maxDay: number = Number.NEGATIVE_INFINITY;
    for (const row of rows) {
      const bStart: number = toDayOrdinal(row.baselineStart);
      const bEnd: number = toDayOrdinal(row.baselineEnd);
      const pStart: number = toDayOrdinal(row.proposedStart);
      const pEnd: number = toDayOrdinal(row.proposedEnd);
      minDay = Math.min(minDay, bStart, pStart);
      maxDay = Math.max(maxDay, bEnd, pEnd, bStart + 1, pStart + 1);
    }
    const spanDays: number = Math.max(1, maxDay - minDay + 1);
    return { minDay, maxDay, spanDays };
  }, [rows]);

  const rowIndexById = useMemo(() => {
    const map = new Map<string, number>();
    for (let i: number = 0; i < rows.length; i++) {
      map.set(rows[i].id, i);
    }
    return map;
  }, [rows]);

  const svgWidth: number = Math.max(540, LABEL_COL_WIDTH + range.spanDays * PX_PER_DAY + RIGHT_PAD);
  const svgHeight: number = TOP_AXIS_HEIGHT + Math.max(1, rows.length) * ROW_HEIGHT + 18;

  const xForDate = (isoDate: string): number =>
    LABEL_COL_WIDTH + (toDayOrdinal(isoDate) - range.minDay) * PX_PER_DAY;

  const tickStepDays: number = range.spanDays > 28 ? 7 : range.spanDays > 14 ? 3 : 2;
  const axisTicks: { day: number; label: string; x: number }[] = [];
  for (let offset: number = 0; offset <= range.spanDays; offset += tickStepDays) {
    const day: number = range.minDay + offset;
    const iso: string = new Date(day * DAY_MS).toISOString().slice(5, 10);
    axisTicks.push({
      day,
      label: iso,
      x: LABEL_COL_WIDTH + offset * PX_PER_DAY,
    });
  }

  return (
    <section
      aria-label={title}
      data-testid="cpm-timeline"
      className="card"
      style={{ padding: '18px 20px', maxWidth: '100%' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
        <div style={{ minWidth: 0 }}>
          <p className="eyebrow" style={{ margin: '0 0 4px' }}>
            CRITICAL-PATH SCHEDULE SIMULATION
          </p>
          <h2 style={{ fontSize: '16px', margin: 0 }}>{title}</h2>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn ${viewMode === 'svg' ? 'primary' : ''}`}
            aria-pressed={viewMode === 'svg'}
            onClick={() => setViewMode('svg')}
            data-testid="cpm-view-svg-btn"
          >
            <GitBranch size={14} aria-hidden="true" />
            <span>Timeline (SVG)</span>
          </button>
          <button
            type="button"
            className={`btn ${viewMode === 'table' ? 'primary' : ''}`}
            aria-pressed={viewMode === 'table'}
            onClick={() => setViewMode('table')}
            data-testid="cpm-view-table-btn"
          >
            <TableIcon size={14} aria-hidden="true" />
            <span>Data Table</span>
          </button>
        </div>
      </div>

      {impact && (
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', padding: '10px 12px', borderRadius: '8px', background: '#f5f7ef', border: '1px solid var(--line, #e6e9e2)', marginBottom: '12px', fontSize: '12px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <CalendarClock size={14} aria-hidden="true" />
            <strong>Finish:</strong> {impact.beforeFinishDateExclusive} → {impact.afterFinishDateExclusive}
          </span>
          <span
            data-testid="cpm-finish-delta-badge"
            className={`badge ${impact.finishSlipWorkingDays > 0 ? 'amber' : 'green'}`}
          >
            {impact.finishSlipWorkingDays > 0
              ? `+${impact.finishSlipWorkingDays} working days (+${impact.finishSlipCalendarDays} cal days)`
              : '0 working days slip (within buffer)'}
          </span>
          <span className="badge neutral">
            Affected milestones: {impact.affectedMilestoneCount}
          </span>
          {impact.promiseStatus.promiseDate && (
            <span
              className={`badge ${
                impact.promiseStatus.status === 'exceeds-promise-date' ? 'amber' : 'green'
              }`}
            >
              Promise {impact.promiseStatus.promiseDate}: {impact.promiseStatus.status}
            </span>
          )}
        </div>
      )}

      <p style={{ fontSize: '11px', color: 'var(--muted, #4d6047)', margin: '0 0 12px' }}>
        <AlertCircle size={12} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '4px' }} />
        Internal delivery simulation only — not a client commitment or invoice deadline.
      </p>

      {rows.length === 0 ? (
        <p style={{ fontSize: '13px', color: 'var(--muted, #4d6047)' }}>
          No scheduled delivery tasks available to plot.
        </p>
      ) : (
        <>
          {viewMode === 'svg' && (
            <div
              data-testid="cpm-svg-scroll-container"
              style={{ width: '100%', overflowX: 'auto', border: '1px solid var(--line, #e6e9e2)', borderRadius: '9px', background: '#ffffff' }}
            >
              <svg
                role="img"
                aria-label={`${title}: ${rows.length} scheduled tasks`}
                data-testid="cpm-svg-chart"
                width={svgWidth}
                height={svgHeight}
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                style={{ display: 'block', fontFamily: "'DM Sans', system-ui, sans-serif" }}
              >
                <defs>
                  <marker id="cpm-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#6f806d" />
                  </marker>
                  <marker id="cpm-arrow-sim" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#996426" />
                  </marker>
                </defs>

                {axisTicks.map(tick => (
                  <g key={`tick-${tick.day}`}>
                    <line x1={tick.x} y1={TOP_AXIS_HEIGHT} x2={tick.x} y2={svgHeight - 8} stroke="#edf0e7" strokeWidth="1" />
                    <text x={tick.x + 2} y={22} fontSize="10" fill="#4d6047">
                      {tick.label}
                    </text>
                  </g>
                ))}

                {edges.map((edge, idx) => {
                  const fromIdx: number | undefined = rowIndexById.get(edge.fromId);
                  const toIdx: number | undefined = rowIndexById.get(edge.toId);
                  if (fromIdx === undefined || toIdx === undefined) return null;
                  const fromRow = rows[fromIdx];
                  const toRow = rows[toIdx];
                  const x1: number = xForDate(fromRow.proposedEnd);
                  const y1: number = TOP_AXIS_HEIGHT + fromIdx * ROW_HEIGHT + 24;
                  const x2: number = xForDate(toRow.proposedStart);
                  const y2: number = TOP_AXIS_HEIGHT + toIdx * ROW_HEIGHT + 24;
                  const midX: number = Math.max(x1 + 8, (x1 + x2) / 2);
                  return (
                    <path
                      key={`edge-${idx}-${edge.fromId}-${edge.toId}`}
                      d={`M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`}
                      fill="none"
                      stroke={edge.isSimulated ? '#996426' : '#8da089'}
                      strokeWidth={edge.isSimulated ? 1.5 : 1.2}
                      strokeDasharray={edge.isSimulated ? '4 3' : undefined}
                      markerEnd={edge.isSimulated ? 'url(#cpm-arrow-sim)' : 'url(#cpm-arrow)'}
                    />
                  );
                })}

                {rows.map((row, idx) => {
                  const y: number = TOP_AXIS_HEIGHT + idx * ROW_HEIGHT;
                  const baseX: number = xForDate(row.baselineStart);
                  const baseW: number = Math.max(10, xForDate(row.baselineEnd) - baseX);
                  const propX: number = xForDate(row.proposedStart);
                  const propW: number = Math.max(10, xForDate(row.proposedEnd) - propX);
                  const hasSlip: boolean = row.startSlipWorkingDays !== 0 || row.endSlipWorkingDays !== 0;
                  const isSelected: boolean = activeRow?.id === row.id;

                  const barFill: string = row.isSimulatedExtra
                    ? '#996426'
                    : row.onCriticalPath
                      ? '#2b6448'
                      : '#6f9273';

                  const ariaSummary: string = `${row.label} (${row.kind}). Baseline ${row.baselineStart} to ${row.baselineEnd}. Proposed ${row.proposedStart} to ${row.proposedEnd}. Slip ${formatDayDelta(row.endSlipWorkingDays)}. Slack ${row.slackWorkingDays} working days.${row.onCriticalPath ? ' Critical path.' : ''}`;

                  return (
                    <g
                      key={row.id}
                      role="button"
                      tabIndex={0}
                      aria-label={ariaSummary}
                      data-testid={`cpm-bar-${row.id}`}
                      onClick={() => setSelectedId(row.id)}
                      onFocus={() => setSelectedId(row.id)}
                      onMouseEnter={() => setSelectedId(row.id)}
                      onKeyDown={event => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelectedId(row.id);
                        }
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <rect x={0} y={y} width={svgWidth} height={ROW_HEIGHT} fill={isSelected ? '#f3f7ec' : idx % 2 === 0 ? '#ffffff' : '#fafbf8'} />
                      <text x={10} y={y + 20} fontSize="11" fontWeight={row.onCriticalPath ? 700 : 500} fill="#263d33">
                        {row.label.length > 24 ? `${row.label.slice(0, 23)}…` : row.label}
                      </text>
                      <text x={10} y={y + 34} fontSize="9" fill="#4d6047">
                        {row.isSimulatedExtra ? 'Proposed extra' : row.onCriticalPath ? 'Critical path' : `Slack: ${row.slackWorkingDays}d`}
                      </text>

                      {hasSlip && !row.isSimulatedExtra && (
                        <rect x={baseX} y={y + 8} width={baseW} height={10} rx={3} fill="#dfe6d9" stroke="#9fb09a" strokeWidth="1" />
                      )}

                      <rect
                        x={propX}
                        y={hasSlip && !row.isSimulatedExtra ? y + 21 : y + 13}
                        width={propW}
                        height={16}
                        rx={4}
                        fill={barFill}
                        stroke={isSelected ? '#1b3025' : 'none'}
                        strokeWidth={isSelected ? 1.5 : 0}
                      />

                      {!row.onCriticalPath && row.slackWorkingDays > 0 && (
                        <line
                          x1={propX + propW}
                          y1={y + 21}
                          x2={propX + propW + Math.min(row.slackWorkingDays * PX_PER_DAY, 88)}
                          y2={y + 21}
                          stroke="#9eb09b"
                          strokeWidth="2"
                          strokeDasharray="3 3"
                        />
                      )}

                      {row.endSlipWorkingDays !== 0 && (
                        <text x={propX + propW + 6} y={y + 33} fontSize="10" fontWeight={700} fill="#996426">
                          {formatDayDelta(row.endSlipWorkingDays)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          )}

          {viewMode === 'svg' && activeRow && (
            <div
              aria-live="polite"
              data-testid="cpm-active-detail"
              style={{ marginTop: '10px', padding: '10px 12px', borderRadius: '8px', background: '#fcfdf9', border: '1px solid var(--line, #e6e9e2)', fontSize: '12px', display: 'flex', flexWrap: 'wrap', gap: '12px' }}
            >
              <strong>{activeRow.label}</strong>
              <span>Baseline: {activeRow.baselineStart} → {activeRow.baselineEnd}</span>
              <span>Proposed: {activeRow.proposedStart} → {activeRow.proposedEnd}</span>
              <span>Slip: {formatDayDelta(activeRow.endSlipWorkingDays)}</span>
              <span>Slack: {activeRow.slackWorkingDays} working days</span>
              <span>{activeRow.onCriticalPath ? 'Critical path' : 'Non-critical'}</span>
            </div>
          )}

          <div
            data-testid="cpm-table-container"
            style={
              viewMode === 'table'
                ? { width: '100%', overflowX: 'auto' }
                : { position: 'absolute', width: '1px', height: '1px', padding: 0, margin: '-1px', overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 }
            }
          >
            <table data-testid="cpm-data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '8px', borderBottom: '1px solid var(--line, #e6e9e2)' }}>Task</th>
                  <th style={{ textAlign: 'left', padding: '8px', borderBottom: '1px solid var(--line, #e6e9e2)' }}>Baseline</th>
                  <th style={{ textAlign: 'left', padding: '8px', borderBottom: '1px solid var(--line, #e6e9e2)' }}>Proposed</th>
                  <th style={{ textAlign: 'left', padding: '8px', borderBottom: '1px solid var(--line, #e6e9e2)' }}>Delta</th>
                  <th style={{ textAlign: 'left', padding: '8px', borderBottom: '1px solid var(--line, #e6e9e2)' }}>Slack / Path</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={`row-${row.id}`}>
                    <td style={{ padding: '8px', borderBottom: '1px solid #edf0e7', fontWeight: 600 }}>{row.label}</td>
                    <td style={{ padding: '8px', borderBottom: '1px solid #edf0e7' }}>{row.baselineStart} → {row.baselineEnd}</td>
                    <td style={{ padding: '8px', borderBottom: '1px solid #edf0e7' }}>{row.proposedStart} → {row.proposedEnd}</td>
                    <td style={{ padding: '8px', borderBottom: '1px solid #edf0e7' }}>{formatDayDelta(row.endSlipWorkingDays)}</td>
                    <td style={{ padding: '8px', borderBottom: '1px solid #edf0e7' }}>
                      {row.isSimulatedExtra ? 'Proposed extra' : row.onCriticalPath ? 'Critical path (0d slack)' : `${row.slackWorkingDays}d slack`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

export type { BaselineTaskSlack };
