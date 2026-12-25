import crypto from 'node:crypto';
import type { AgentActivityState, HealthStatus, WorkspaceSummary, NotificationItem } from './types.ts';
export function normalizeAgentState(raw: unknown): AgentActivityState {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (['needs_input', 'needs-input', 'waiting', 'permission', 'prompt', 'attention', 'needs approval'].includes(s)) {
    return 'needs_input';
  }
  if (['working', 'running', 'active', 'thinking', 'busy'].includes(s)) {
    return 'working';
  }
  if (['idle', 'ready', 'done', 'completed'].includes(s)) {
    return 'idle';
  }
  if (['ended', 'stopped', 'exited', 'hibernated'].includes(s)) {
    return 'ended';
  }
  return 'unknown';
}

export function hashText(text: string): string {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);
}

export function computeStateRevision(
  health: HealthStatus,
  workspaces: WorkspaceSummary[],
  notifications: NotificationItem[],
  extra?: Record<string, unknown>
): string {
  // Exclude volatile wall-clock fields (e.g., observedAt) from semantic revision hashing
  const { observedAt: _observedAt, ...stableHealth } = health;
  const payload = extra
    ? { health: stableHealth, workspaces, notifications, ...extra }
    : { health: stableHealth, workspaces, notifications };
  return crypto
    .createHash('sha1')
    .update(JSON.stringify(payload))
    .digest('hex')
    .slice(0, 16);
}
