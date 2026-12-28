import { EventEmitter } from 'node:events';

export type WorkspaceVersionEvent = {
  mode: 'demo' | 'sandbox';
  projectId: string;
  version: number;
  updatedAt: string;
};

const WORKSPACE_EVENT_NAME = 'workspace:version';

const bus = new EventEmitter();
bus.setMaxListeners(100);

/**
 * Broadcasts a sanitized workspace version bump (zero private owner fields).
 */
export function emitWorkspaceEvent(event: WorkspaceVersionEvent): void {
  const sanitized: WorkspaceVersionEvent = {
    mode: event.mode,
    projectId: event.projectId,
    version: event.version,
    updatedAt: event.updatedAt,
  };
  bus.emit(WORKSPACE_EVENT_NAME, sanitized);
}

/**
 * Subscribes to workspace version bumps and returns an idempotent unsubscribe function.
 */
export function subscribeWorkspaceEvents(
  listener: (event: WorkspaceVersionEvent) => void,
): () => void {
  bus.on(WORKSPACE_EVENT_NAME, listener);
  let active: boolean = true;
  return () => {
    if (!active) return;
    active = false;
    bus.off(WORKSPACE_EVENT_NAME, listener);
  };
}

export function formatSseEvent(eventName: string, data: unknown): string {
  const safeName: string = eventName.replace(/[\r\n]/g, '');
  return `event: ${safeName}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function activeWorkspaceListenerCount(): number {
  return bus.listenerCount(WORKSPACE_EVENT_NAME);
}
