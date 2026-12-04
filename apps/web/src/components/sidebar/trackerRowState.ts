import type {
  EnvironmentId,
  ThreadId,
  TrackerAgent,
  TrackerRoots,
  TrackerStatus,
  TrackerStuckReason,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuerySelector } from "~/state/query";

/** The parts of a root agent a session row shows. */
export interface TrackerRowState {
  readonly summary: string | null;
  readonly status: TrackerStatus;
  readonly stuckReason: TrackerStuckReason | null;
  readonly detail: string | null;
  readonly openTasks: number;
  readonly runningTasks: number;
  readonly childCount: number;
  readonly runStartedAt: string | null;
}

const ROW_STATE_KEYS = [
  "summary",
  "status",
  "stuckReason",
  "detail",
  "openTasks",
  "runningTasks",
  "childCount",
  "runStartedAt",
] as const satisfies ReadonlyArray<keyof TrackerRowState>;

const agentsByRoots = new WeakMap<TrackerRoots, ReadonlyMap<string, TrackerAgent>>();

function agentsOf(roots: TrackerRoots): ReadonlyMap<string, TrackerAgent> {
  const cached = agentsByRoots.get(roots);
  if (cached) return cached;
  const agents = new Map(roots.agents.map((agent) => [agent.id, agent] as const));
  agentsByRoots.set(roots, agents);
  return agents;
}

function rowStateOf(agent: TrackerAgent): TrackerRowState {
  return {
    summary: agent.summary,
    status: agent.status,
    stuckReason: agent.stuckReason,
    detail: agent.detail,
    openTasks: agent.openTasks,
    runningTasks: agent.runningTasks,
    childCount: agent.childCount,
    runStartedAt: agent.runStartedAt,
  };
}

type RootsResult = AsyncResult.AsyncResult<TrackerRoots, unknown>;

// Every roots frame decodes fresh agents. A row keeps its last state while its own fields hold,
// so one agent's change re-renders only that agent's row.
const selectorByThreadKey = new Map<string, (result: RootsResult) => TrackerRowState | null>();

function rowStateSelector(threadKey: string, threadId: string) {
  const cached = selectorByThreadKey.get(threadKey);
  if (cached) return cached;
  let last: TrackerRowState | null = null;
  const select = (result: RootsResult): TrackerRowState | null => {
    const roots = AsyncResult.getOrElse(result, () => null);
    const agent = roots === null ? undefined : agentsOf(roots).get(threadId);
    const next = agent === undefined ? null : rowStateOf(agent);
    const previous = last;
    if (
      next !== null &&
      previous !== null &&
      ROW_STATE_KEYS.every((key) => previous[key] === next[key])
    ) {
      return previous;
    }
    last = next;
    return next;
  };
  selectorByThreadKey.set(threadKey, select);
  return select;
}

/**
 * The tracker's view of a root thread (agent id is thread id), or null while the environment's
 * tracker has not reported it. Pass a null environment to skip the subscription.
 */
export function useTrackerRowState(
  environmentId: EnvironmentId | null,
  threadId: ThreadId,
): TrackerRowState | null {
  return useEnvironmentQuerySelector(
    environmentId === null
      ? null
      : orchestrationEnvironment.v2.trackerRoots({ environmentId, input: {} }),
    rowStateSelector(`${environmentId ?? ""}:${threadId}`, threadId),
  );
}
