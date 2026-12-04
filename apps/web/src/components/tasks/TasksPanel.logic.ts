import type { TrackerAgent, TrackerAnchor, TrackerFamily, TrackerTask } from "@t3tools/contracts";

import { TRACKER_STATUS_RANK } from "~/components/control-room/StatusIcon";

/** Server detail for a task left open when its agent's run ended. */
export const STOPPED_WITH_OPEN_TASK = "stopped_with_open_task";

const updatedAtMs = (value: string) => {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
};

/** The agent's own tasks: stuck first, then the most recently updated. */
export function agentTasks(family: TrackerFamily, agentId: string): ReadonlyArray<TrackerTask> {
  return family.tasks
    .filter((task) => task.agentId === agentId)
    .toSorted(
      (a, b) =>
        TRACKER_STATUS_RANK[a.status] - TRACKER_STATUS_RANK[b.status] ||
        updatedAtMs(b.updatedAt) - updatedAtMs(a.updatedAt),
    );
}

/** The entry to jump to when a task opens: where it last changed. */
export function latestAnchor(task: TrackerTask): TrackerAnchor | null {
  return task.anchors.at(-1) ?? null;
}

export interface SubagentRow {
  readonly agent: TrackerAgent;
  /** The parent's task that started this agent, when the parent recorded one. */
  readonly task: TrackerTask | null;
}

/**
 * The agent's direct children, stuck first. Within a status they keep the server's
 * order so rows do not jump around while their runs update.
 */
export function subagentRows(family: TrackerFamily, parentId: string): ReadonlyArray<SubagentRow> {
  const spawnTasks = new Map<string, TrackerTask>();
  for (const task of family.tasks) {
    if (task.agentId === parentId && task.childAgentId !== null) {
      spawnTasks.set(task.childAgentId, task);
    }
  }
  return family.agents
    .filter((agent) => agent.parentId === parentId)
    .toSorted((a, b) => TRACKER_STATUS_RANK[a.status] - TRACKER_STATUS_RANK[b.status])
    .map((agent) => ({ agent, task: spawnTasks.get(agent.id) ?? null }));
}
