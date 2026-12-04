import type {
  TrackerAgent,
  TrackerAnchor,
  TrackerFamily,
  TrackerStatus,
  TrackerStuckReason,
  TrackerTask,
} from "@t3tools/contracts/tracker";

export type PlanStepStatus = "pending" | "running" | "completed";

export type SubagentStatus =
  | "idle"
  | "pending"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export type RunStatus =
  | "preparing"
  | "queued"
  | "starting"
  | "running"
  | "waiting"
  | "completed"
  | "interrupted"
  | "failed"
  | "cancelled"
  | "rolled_back";

export interface PlanStep {
  readonly id: string;
  readonly text: string;
  readonly status: PlanStepStatus;
}

/**
 * Facts an adapter reports. The ledger never infers a status a fact already gives; it only blocks
 * an agent's own open tasks while the agent has stopped.
 */
export type TrackerEvent =
  | {
      readonly type: "agent.seen";
      readonly agentId: string;
      readonly parentId: string | null;
      readonly title: string | null;
      readonly at: string;
    }
  | { readonly type: "agent.removed"; readonly agentId: string; readonly at: string }
  | {
      readonly type: "agent.engine";
      readonly agentId: string;
      readonly engine: string;
      readonly at: string;
    }
  | {
      readonly type: "plan.updated";
      readonly agentId: string;
      readonly entryId: string;
      readonly steps: ReadonlyArray<PlanStep>;
      readonly at: string;
    }
  | {
      readonly type: "subagent.updated";
      readonly subagentId: string;
      /** The agent whose chat holds the spawn. */
      readonly parentAgentId: string;
      /** The node the subagent hangs from; a subagent's own node when it is nested. */
      readonly parentNodeId: string | null;
      readonly childAgentId: string | null;
      readonly title: string | null;
      readonly prompt: string;
      readonly status: SubagentStatus;
      readonly progress: string | null;
      readonly result: string | null;
      readonly engine: string | null;
      readonly at: string;
    }
  | {
      readonly type: "subagent.anchored";
      readonly subagentId: string;
      readonly parentAgentId: string;
      readonly entryId: string;
      readonly at: string;
    }
  | {
      /** `key` belongs to `target`, which is another key or an agent ID. */
      readonly type: "alias";
      readonly key: string;
      readonly target: string;
      readonly at: string;
    }
  | {
      readonly type: "request.updated";
      /** The chat that shows the request. */
      readonly agentId: string;
      /** An alias key for the agent that asks, when another chat shows its request. */
      readonly ownerKey: string | null;
      readonly requestId: string;
      readonly kind: string;
      readonly open: boolean;
      readonly at: string;
    }
  | {
      readonly type: "request.anchored";
      readonly agentId: string;
      readonly requestId: string;
      readonly entryId: string;
      readonly at: string;
    }
  | {
      readonly type: "run.updated";
      readonly agentId: string;
      readonly runId: string;
      readonly status: RunStatus;
      /** The user message that started the run. */
      readonly entryId: string | null;
      readonly at: string;
    }
  | {
      readonly type: "error.reported";
      readonly agentId: string;
      readonly entryId: string;
      readonly message: string;
      readonly at: string;
    }
  /** The facts below come from the background tracker agent, which reads the chat after a run. */
  | {
      readonly type: "summary.updated";
      readonly agentId: string;
      readonly summary: string;
      readonly at: string;
    }
  | {
      /** A commitment the agent made in prose. `key` is stable across runs of the same agent. */
      readonly type: "task.proposed";
      readonly agentId: string;
      readonly key: string;
      readonly title: string;
      readonly entryId: string;
      readonly link: string | null;
      readonly done: boolean;
      readonly at: string;
    }
  | {
      /** A short display title; it lapses when the task's own text changes. */
      readonly type: "task.retitled";
      readonly taskId: string;
      readonly title: string;
      readonly at: string;
    };

/** The detail of a task left open when its agent's run ended. */
export const STOPPED_WITH_OPEN_TASK = "stopped_with_open_task";

interface RequestState {
  owner: string | null;
  kind: string | null;
  open: boolean;
  entry: { readonly agentId: string; readonly entryId: string } | null;
}

interface AgentState {
  id: string;
  parentId: string | null;
  subagentId: string | null;
  title: string | null;
  engine: string | null;
  startAnchor: TrackerAnchor | null;
  run: { id: string; status: RunStatus; entryId: string | null } | null;
  runStartedAt: string | null;
  lastError: { message: string; entryId: string } | null;
  summary: string | null;
  createdAt: string;
  updatedAt: string;
}

interface TaskState {
  id: string;
  agentId: string;
  source: "plan" | "subagent" | "tracker";
  /** `replace`: the step list is complete on every update. `merge`: steps carry stable IDs. */
  semantics: "replace" | "merge";
  title: string;
  /** A short title for `forTitle`; shown only while `title` still equals it. */
  shortTitle: { readonly forTitle: string; readonly title: string } | null;
  /** The status the task's source last gave it. */
  status: TrackerStatus;
  /** Set when the agent's run ended with this task open; cleared when its next run starts. */
  stoppedShort: boolean;
  stuckReason: TrackerStuckReason | null;
  detail: string | null;
  childAgentId: string | null;
  link: string | null;
  entryId: string | null;
  /** The chat that holds `entryId`; Claude writes nested spawns into the root chat. */
  entryAgentId: string | null;
  anchors: TrackerAnchor[];
  createdAt: string;
  updatedAt: string;
}

/** JSON-safe, so a host can persist it as is. */
export interface LedgerState {
  readonly version: 3;
  agents: Record<string, AgentState>;
  tasks: Record<string, TaskState>;
  /** Subagent node ID → the agent that runs it, for nesting by node. */
  subagentAgents: Record<string, string>;
  aliases: Record<string, string>;
  /** Open requests, and anchors that arrive before their request opens. */
  requests: Record<string, RequestState>;
}

export const LEDGER_VERSION = 3;

export function emptyLedger(): LedgerState {
  return {
    version: LEDGER_VERSION,
    agents: {},
    tasks: {},
    subagentAgents: {},
    aliases: {},
    requests: {},
  };
}

const MAX_ALIAS_HOPS = 8;

/**
 * The agent a key leads to, or null when the chain ends anywhere else. A chain may end at an agent
 * ID or at a subagent node, which stands for the agent that runs it.
 */
function resolveAlias(state: LedgerState, key: string): string | null {
  let current = key;
  for (let hop = 0; hop < MAX_ALIAS_HOPS; hop += 1) {
    const next = state.aliases[current];
    if (next === undefined) break;
    current = next;
  }
  const agentId = state.subagentAgents[current] ?? current;
  return state.agents[agentId] === undefined ? null : agentId;
}

const MAX_TITLE = 120;
const MAX_DETAIL = 500;
const MAX_SUMMARY = 120;
const MAX_KEY = 80;

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

function firstLine(text: string): string {
  return text.trim().split("\n", 1)[0] ?? "";
}

function ensureAgent(state: LedgerState, agentId: string, at: string): AgentState {
  const existing = state.agents[agentId];
  if (existing !== undefined) return existing;
  const created: AgentState = {
    id: agentId,
    parentId: null,
    subagentId: null,
    title: null,
    engine: null,
    startAnchor: null,
    run: null,
    runStartedAt: null,
    lastError: null,
    summary: null,
    createdAt: at,
    updatedAt: at,
  };
  state.agents[agentId] = created;
  return created;
}

/** Walks up the parent chain. A cycle, which only bad input can make, stops at the repeat. */
export function rootOf(state: LedgerState, agentId: string): string {
  const seen = new Set<string>();
  let current = agentId;
  while (!seen.has(current)) {
    seen.add(current);
    const parent = state.agents[current]?.parentId ?? null;
    if (parent === null || state.agents[parent] === undefined) return current;
    current = parent;
  }
  return current;
}

function setParent(state: LedgerState, agent: AgentState, parentId: string | null): void {
  if (parentId === null || parentId === agent.id) return;
  // Refuse a link that would close a loop.
  if (rootOf(state, parentId) === agent.id && state.agents[parentId] !== undefined) return;
  agent.parentId = parentId;
}

function addAnchor(task: TaskState, at: string): void {
  if (task.entryId === null) return;
  const last = task.anchors.at(-1);
  const agentId = task.entryAgentId ?? task.agentId;
  if (
    last !== undefined &&
    last.agentId === agentId &&
    last.entryId === task.entryId &&
    last.status === task.status
  )
    return;
  task.anchors.push({ agentId, entryId: task.entryId, status: task.status, at });
}

function planStatus(status: PlanStepStatus): TrackerStatus {
  switch (status) {
    case "pending":
      return "not_started";
    case "running":
      return "running";
    case "completed":
      return "done";
  }
}

function subagentStatus(status: SubagentStatus): {
  readonly status: TrackerStatus;
  readonly reason: TrackerStuckReason | null;
} {
  switch (status) {
    case "idle":
    case "pending":
      return { status: "not_started", reason: null };
    case "running":
      return { status: "running", reason: null };
    case "waiting":
      return { status: "stuck", reason: "waiting_on_user" };
    case "failed":
    case "interrupted":
      return { status: "stuck", reason: "failed" };
    case "completed":
    case "cancelled":
      return { status: "done", reason: null };
  }
}

function planTaskKey(
  agentId: string,
  step: PlanStep,
): {
  readonly id: string;
  readonly semantics: TaskState["semantics"];
} {
  // Claude's TaskCreate steps keep their native ID. TodoWrite and Codex number steps by position.
  if (step.id.startsWith("task-")) return { id: `plan:${agentId}:${step.id}`, semantics: "merge" };
  const text = step.text.trim().toLowerCase().replace(/\s+/g, " ");
  return { id: `plan:${agentId}:text:${text}`, semantics: "replace" };
}

function removeAgent(state: LedgerState, agentId: string): void {
  const doomed = new Set<string>([agentId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const agent of Object.values(state.agents)) {
      if (agent.parentId !== null && doomed.has(agent.parentId) && !doomed.has(agent.id)) {
        doomed.add(agent.id);
        grew = true;
      }
    }
  }
  for (const id of doomed) delete state.agents[id];
  for (const [taskId, task] of Object.entries(state.tasks)) {
    if (doomed.has(task.agentId) || (task.childAgentId !== null && doomed.has(task.childAgentId)))
      delete state.tasks[taskId];
  }
  for (const [nodeId, id] of Object.entries(state.subagentAgents)) {
    if (doomed.has(id)) delete state.subagentAgents[nodeId];
  }
  for (const [key, target] of Object.entries(state.aliases)) {
    if (doomed.has(target)) delete state.aliases[key];
  }
  // Chains that led to a removed agent now lead nowhere.
  for (const key of Object.keys(state.aliases)) {
    if (resolveAlias(state, key) === null) delete state.aliases[key];
  }
  for (const [requestId, request] of Object.entries(state.requests)) {
    if (
      (request.owner !== null && doomed.has(request.owner)) ||
      (request.entry !== null && doomed.has(request.entry.agentId))
    )
      delete state.requests[requestId];
  }
}

/**
 * Applies one event in place and returns the root agents whose family view changed.
 * Replaying an event already applied leaves the ledger unchanged.
 */
export function applyEvent(state: LedgerState, event: TrackerEvent): ReadonlySet<string> {
  switch (event.type) {
    case "agent.seen": {
      const agent = ensureAgent(state, event.agentId, event.at);
      const before = rootOf(state, agent.id);
      // Claude points every nested subagent's thread at the root; the subagent's node is right.
      if (agent.subagentId === null) setParent(state, agent, event.parentId);
      if (event.title !== null) agent.title = event.title;
      agent.updatedAt = event.at;
      return new Set([before, rootOf(state, agent.id)]);
    }
    case "agent.removed": {
      if (state.agents[event.agentId] === undefined) return new Set();
      const root = rootOf(state, event.agentId);
      removeAgent(state, event.agentId);
      return new Set([root]);
    }
    case "agent.engine": {
      const agent = ensureAgent(state, event.agentId, event.at);
      if (agent.engine === event.engine) return new Set();
      agent.engine = event.engine;
      return new Set([rootOf(state, agent.id)]);
    }
    case "plan.updated": {
      ensureAgent(state, event.agentId, event.at);
      const present = new Set<string>();
      let sawReplace = event.steps.length === 0;
      for (const step of event.steps) {
        const key = planTaskKey(event.agentId, step);
        present.add(key.id);
        if (key.semantics === "replace") sawReplace = true;
        const status = planStatus(step.status);
        const existing = state.tasks[key.id];
        if (existing === undefined) {
          const task: TaskState = {
            id: key.id,
            agentId: event.agentId,
            source: "plan",
            semantics: key.semantics,
            title: clip(step.text, MAX_TITLE),
            shortTitle: null,
            status,
            stoppedShort: false,
            stuckReason: null,
            detail: null,
            childAgentId: null,
            link: null,
            entryId: event.entryId,
            entryAgentId: event.agentId,
            anchors: [],
            createdAt: event.at,
            updatedAt: event.at,
          };
          addAnchor(task, event.at);
          state.tasks[key.id] = task;
          continue;
        }
        existing.title = clip(step.text, MAX_TITLE);
        if (existing.status !== status) {
          existing.status = status;
          existing.entryId = event.entryId;
          existing.entryAgentId = event.agentId;
          existing.updatedAt = event.at;
          addAnchor(existing, event.at);
        }
      }
      if (sawReplace) {
        for (const [taskId, task] of Object.entries(state.tasks)) {
          if (
            task.agentId === event.agentId &&
            task.source === "plan" &&
            task.semantics === "replace" &&
            task.status !== "done" &&
            !present.has(taskId)
          )
            delete state.tasks[taskId];
        }
      }
      return new Set([rootOf(state, event.agentId)]);
    }
    case "subagent.updated": {
      const owner = state.subagentAgents[event.parentNodeId ?? ""] ?? event.parentAgentId;
      ensureAgent(state, owner, event.at);
      const childId = event.childAgentId ?? `subagent:${event.subagentId}`;
      const child = ensureAgent(state, childId, event.at);
      const rootsBefore = rootOf(state, childId);
      setParent(state, child, owner);
      child.subagentId = event.subagentId;
      if (event.engine !== null) child.engine = event.engine;
      const title = clip(event.title ?? firstLine(event.prompt), MAX_TITLE);
      if (child.title === null) child.title = title;
      child.updatedAt = event.at;
      state.subagentAgents[event.subagentId] = childId;

      const mapped = subagentStatus(event.status);
      const detail =
        mapped.status === "done" || mapped.status === "stuck"
          ? (event.result ?? event.progress)
          : (event.progress ?? null);
      const taskId = `subagent:${event.subagentId}`;
      const existing = state.tasks[taskId];
      if (existing === undefined) {
        const task: TaskState = {
          id: taskId,
          agentId: owner,
          source: "subagent",
          semantics: "merge",
          title,
          shortTitle: null,
          status: mapped.status,
          stoppedShort: false,
          stuckReason: mapped.reason,
          detail: detail === null ? null : clip(detail, MAX_DETAIL),
          childAgentId: childId,
          link: null,
          entryId: null,
          entryAgentId: null,
          anchors: [],
          createdAt: event.at,
          updatedAt: event.at,
        };
        state.tasks[taskId] = task;
      } else {
        existing.agentId = owner;
        existing.title = title;
        existing.childAgentId = childId;
        existing.detail = detail === null ? existing.detail : clip(detail, MAX_DETAIL);
        if (existing.status !== mapped.status || existing.stuckReason !== mapped.reason) {
          existing.status = mapped.status;
          existing.stuckReason = mapped.reason;
          existing.updatedAt = event.at;
          addAnchor(existing, event.at);
        }
      }
      return new Set([rootsBefore, rootOf(state, childId)]);
    }
    case "subagent.anchored": {
      const task = state.tasks[`subagent:${event.subagentId}`];
      if (
        task === undefined ||
        (task.entryId === event.entryId && task.entryAgentId === event.parentAgentId)
      )
        return new Set();
      task.entryId = event.entryId;
      task.entryAgentId = event.parentAgentId;
      addAnchor(task, event.at);
      const child = task.childAgentId === null ? undefined : state.agents[task.childAgentId];
      if (child !== undefined && child.startAnchor === null) {
        child.startAnchor = {
          agentId: event.parentAgentId,
          entryId: event.entryId,
          status: task.status,
          at: event.at,
        };
      }
      return new Set([rootOf(state, task.agentId)]);
    }
    case "alias": {
      if (event.key === event.target || state.aliases[event.key] === event.target) return new Set();
      state.aliases[event.key] = event.target;
      return new Set();
    }
    case "request.updated": {
      ensureAgent(state, event.agentId, event.at);
      const owner =
        (event.ownerKey === null ? null : resolveAlias(state, event.ownerKey)) ?? event.agentId;
      const existing = state.requests[event.requestId];
      if (!event.open) {
        if (existing === undefined) return new Set();
        delete state.requests[event.requestId];
        if (!existing.open || existing.owner === null) return new Set();
        const agent = state.agents[existing.owner];
        if (agent !== undefined) agent.updatedAt = event.at;
        return new Set([rootOf(state, existing.owner)]);
      }
      if (existing?.open === true && existing.owner === owner) return new Set();
      state.requests[event.requestId] = {
        owner,
        kind: event.kind,
        open: true,
        entry: existing?.entry ?? null,
      };
      ensureAgent(state, owner, event.at).updatedAt = event.at;
      return new Set([rootOf(state, owner)]);
    }
    case "request.anchored": {
      const existing = state.requests[event.requestId];
      if (existing?.entry?.agentId === event.agentId && existing.entry.entryId === event.entryId)
        return new Set();
      const entry = { agentId: event.agentId, entryId: event.entryId };
      if (existing === undefined) {
        state.requests[event.requestId] = { owner: null, kind: null, open: false, entry };
        return new Set();
      }
      existing.entry = entry;
      return existing.open && existing.owner !== null
        ? new Set([rootOf(state, existing.owner)])
        : new Set();
    }
    case "run.updated": {
      const agent = ensureAgent(state, event.agentId, event.at);
      const previous = agent.run;
      if (
        previous !== null &&
        previous.id === event.runId &&
        previous.status === event.status &&
        previous.entryId === event.entryId
      )
        return new Set();
      agent.run = { id: event.runId, status: event.status, entryId: event.entryId };
      const active = runIsActive(event.status);
      const fresh =
        previous === null || previous.id !== event.runId || !runIsActive(previous.status);
      // A new run supersedes the last run's error.
      if (previous?.id !== event.runId && active) agent.lastError = null;
      if (active && fresh) {
        agent.runStartedAt = event.at;
        // Working again: open tasks go back to the status their source gave them.
        for (const task of Object.values(state.tasks))
          if (task.agentId === agent.id) task.stoppedShort = false;
      }
      if (!active) {
        agent.runStartedAt = null;
        for (const task of Object.values(state.tasks))
          if (task.agentId === agent.id && canStopShort(task)) task.stoppedShort = true;
      }
      agent.updatedAt = event.at;
      return new Set([rootOf(state, agent.id)]);
    }
    case "error.reported": {
      const agent = ensureAgent(state, event.agentId, event.at);
      if (agent.lastError?.entryId === event.entryId) return new Set();
      agent.lastError = { message: clip(event.message, MAX_DETAIL), entryId: event.entryId };
      agent.updatedAt = event.at;
      return new Set([rootOf(state, agent.id)]);
    }
    case "summary.updated": {
      const agent = state.agents[event.agentId];
      const summary = clip(event.summary.replace(/\s+/g, " "), MAX_SUMMARY);
      if (agent === undefined || summary.length === 0 || agent.summary === summary)
        return new Set();
      agent.summary = summary;
      return new Set([rootOf(state, agent.id)]);
    }
    case "task.proposed": {
      const agent = state.agents[event.agentId];
      const key = normalizeKey(event.key);
      const title = clip(event.title.replace(/\s+/g, " "), MAX_TITLE);
      if (agent === undefined || key.length === 0 || title.length === 0) return new Set();
      const id = trackerTaskId(agent.id, key);
      const existing = state.tasks[id];
      // A later reading of the chat cannot reopen a task the tracker already saw finish.
      const status: TrackerStatus =
        event.done || existing?.status === "done" ? "done" : "not_started";
      // Proposed after the run ended: the agent already stopped with it open.
      const stoppedShort = agent.run !== null && !runIsActive(agent.run.status);
      if (existing === undefined) {
        const task: TaskState = {
          id,
          agentId: agent.id,
          source: "tracker",
          semantics: "merge",
          title,
          shortTitle: null,
          status,
          stoppedShort,
          stuckReason: null,
          detail: null,
          childAgentId: null,
          link: event.link,
          entryId: event.entryId,
          entryAgentId: agent.id,
          anchors: [],
          createdAt: event.at,
          updatedAt: event.at,
        };
        addAnchor(task, event.at);
        state.tasks[id] = task;
        return new Set([rootOf(state, agent.id)]);
      }
      const link = event.link ?? existing.link;
      if (
        existing.title === title &&
        existing.status === status &&
        existing.link === link &&
        existing.stoppedShort === stoppedShort
      )
        return new Set();
      existing.title = title;
      existing.link = link;
      existing.stoppedShort = stoppedShort;
      if (existing.status !== status) {
        existing.status = status;
        existing.entryId = event.entryId;
        existing.entryAgentId = agent.id;
        existing.updatedAt = event.at;
        addAnchor(existing, event.at);
      }
      return new Set([rootOf(state, agent.id)]);
    }
    case "task.retitled": {
      const task = state.tasks[event.taskId];
      const title = clip(event.title.replace(/\s+/g, " "), MAX_TITLE);
      if (
        task === undefined ||
        title.length === 0 ||
        (task.shortTitle?.forTitle === task.title && task.shortTitle.title === title)
      )
        return new Set();
      task.shortTitle = { forTitle: task.title, title };
      return new Set([rootOf(state, task.agentId)]);
    }
  }
}

/** The ID of the tracker task `key` names for `agentId`. */
export function trackerTaskId(agentId: string, key: string): string {
  return `tracker:${agentId}:${normalizeKey(key)}`;
}

function normalizeKey(key: string): string {
  return key.trim().toLowerCase().replace(/\s+/g, "-").slice(0, MAX_KEY);
}

/** Plan steps and tracker tasks are the agent's own work; a spawn's status belongs to its child. */
function canStopShort(task: TaskState): boolean {
  return (
    (task.source === "plan" || task.source === "tracker") &&
    (task.status === "not_started" || task.status === "running")
  );
}

/** Whether `agentId` has a run in progress. */
export function agentRunActive(state: LedgerState, agentId: string): boolean {
  const run = state.agents[agentId]?.run;
  return run !== undefined && run !== null && runIsActive(run.status);
}

function runIsActive(status: RunStatus): boolean {
  return (
    status === "preparing" ||
    status === "queued" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

const RANK: Record<TrackerStatus, number> = { done: 0, not_started: 1, running: 2, stuck: 3 };

interface OwnStatus {
  readonly status: TrackerStatus;
  readonly reason: TrackerStuckReason | null;
  readonly detail: string | null;
  readonly anchor: TrackerAnchor | null;
}

function stoppedShort(task: TaskState): boolean {
  return task.stoppedShort && canStopShort(task);
}

function ownStatus(
  state: LedgerState,
  agent: AgentState,
  stopped: TaskState | undefined,
): OwnStatus {
  const open = Object.values(state.requests).filter(
    (request) => request.open && request.owner === agent.id,
  );
  if (open.length > 0) {
    const anchored = open.find((request) => request.entry !== null) ?? open[0]!;
    return {
      status: "stuck",
      reason: "waiting_on_user",
      detail: anchored.kind,
      anchor:
        anchored.entry === null
          ? null
          : {
              agentId: anchored.entry.agentId,
              entryId: anchored.entry.entryId,
              status: "stuck",
              at: agent.updatedAt,
            },
    };
  }
  const run = agent.run;
  if (run !== null && (run.status === "failed" || run.status === "interrupted")) {
    const entryId = agent.lastError?.entryId ?? run.entryId;
    return {
      status: "stuck",
      reason: "failed",
      detail: agent.lastError?.message ?? run.status,
      anchor:
        entryId === null
          ? null
          : { agentId: agent.id, entryId, status: "stuck", at: agent.updatedAt },
    };
  }
  const spawn = agent.subagentId === null ? undefined : state.tasks[`subagent:${agent.subagentId}`];
  if (run !== null && runIsActive(run.status))
    return { status: "running", reason: null, detail: null, anchor: null };
  if (stopped !== undefined) {
    const last = stopped.anchors.at(-1);
    return {
      status: "stuck",
      reason: "blocked",
      detail: STOPPED_WITH_OPEN_TASK,
      anchor: last === undefined ? null : { ...last, status: "stuck" },
    };
  }
  if (spawn !== undefined)
    return {
      status: spawn.status,
      reason: spawn.stuckReason,
      detail: spawn.status === "stuck" ? spawn.detail : null,
      anchor: null,
    };
  if (run !== null) return { status: "done", reason: null, detail: null, anchor: null };
  return { status: "not_started", reason: null, detail: null, anchor: null };
}

interface Rolled {
  readonly status: TrackerStatus;
  readonly reason: TrackerStuckReason | null;
}

/** The view a client renders: every agent under `rootId`, rolled up, with effective task status. */
export function familyView(state: LedgerState, rootId: string): TrackerFamily {
  const members = Object.values(state.agents).filter((agent) => rootOf(state, agent.id) === rootId);
  const memberIds = new Set(members.map((agent) => agent.id));
  const tasks = Object.values(state.tasks).filter((task) => memberIds.has(task.agentId));
  return buildFamily(state, rootId, members, tasks);
}

/**
 * Each root agent's rolled-up row, keyed by root. `only` limits the work to those roots; a root
 * it names that is no longer a root is absent from the result.
 */
export function rootViews(
  state: LedgerState,
  only?: ReadonlySet<string>,
): ReadonlyMap<string, TrackerAgent> {
  const families = new Map<string, { agents: AgentState[]; tasks: TaskState[] }>();
  const rootByAgent = new Map<string, string>();
  for (const agent of Object.values(state.agents)) {
    const root = rootOf(state, agent.id);
    if (only !== undefined && !only.has(root)) continue;
    rootByAgent.set(agent.id, root);
    const family = families.get(root) ?? { agents: [], tasks: [] };
    family.agents.push(agent);
    families.set(root, family);
  }
  for (const task of Object.values(state.tasks)) {
    const root = rootByAgent.get(task.agentId);
    if (root !== undefined) families.get(root)!.tasks.push(task);
  }
  const views = new Map<string, TrackerAgent>();
  for (const [root, family] of families) {
    const view = buildFamily(state, root, family.agents, family.tasks).agents[0];
    if (view !== undefined) views.set(root, view);
  }
  return views;
}

function buildFamily(
  state: LedgerState,
  rootId: string,
  members: ReadonlyArray<AgentState>,
  memberTasks: ReadonlyArray<TaskState>,
): TrackerFamily {
  const memberIds = new Set(members.map((agent) => agent.id));
  const children = new Map<string, AgentState[]>();
  for (const agent of members) {
    if (agent.parentId === null || !memberIds.has(agent.parentId)) continue;
    const list = children.get(agent.parentId) ?? [];
    list.push(agent);
    children.set(agent.parentId, list);
  }

  const stopped = new Map<string, TaskState>();
  for (const task of memberTasks) {
    if (stoppedShort(task) && !stopped.has(task.agentId)) stopped.set(task.agentId, task);
  }
  const own = new Map<string, OwnStatus>();
  for (const agent of members) own.set(agent.id, ownStatus(state, agent, stopped.get(agent.id)));

  const rolled = new Map<string, Rolled>();
  const roll = (agent: AgentState, visiting: Set<string>): Rolled => {
    const cached = rolled.get(agent.id);
    if (cached !== undefined) return cached;
    const self = own.get(agent.id)!;
    let best: Rolled = { status: self.status, reason: self.reason };
    if (!visiting.has(agent.id)) {
      visiting.add(agent.id);
      for (const child of children.get(agent.id) ?? []) {
        const childRolled = roll(child, visiting);
        // Children raise a parent to running or stuck. A child's pending or done state never
        // lowers or masks the parent's own state.
        if (
          (childRolled.status === "stuck" || childRolled.status === "running") &&
          RANK[childRolled.status] > RANK[best.status]
        )
          best = childRolled;
      }
      visiting.delete(agent.id);
    }
    rolled.set(agent.id, best);
    return best;
  };
  for (const agent of members) roll(agent, new Set());

  const tasks: TrackerTask[] = memberTasks
    .map((task) => {
      const child = task.childAgentId === null ? undefined : rolled.get(task.childAgentId);
      const halted = stoppedShort(task);
      // A spawn task mirrors its agent's rolled state once that agent says more than the spawn.
      const effective: Rolled = halted
        ? { status: "stuck", reason: "blocked" }
        : child !== undefined && (child.status === "stuck" || task.status !== "done")
          ? child
          : { status: task.status, reason: task.stuckReason };
      return {
        id: task.id,
        agentId: task.agentId,
        source: task.source,
        title: task.shortTitle?.forTitle === task.title ? task.shortTitle.title : task.title,
        status: effective.status,
        stuckReason: effective.status === "stuck" ? effective.reason : null,
        detail: halted ? STOPPED_WITH_OPEN_TASK : task.detail,
        childAgentId: task.childAgentId,
        link: task.link,
        anchors: task.anchors,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
      };
    })
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

  const tasksByAgent = new Map<string, TrackerTask[]>();
  for (const task of tasks) {
    const list = tasksByAgent.get(task.agentId) ?? [];
    list.push(task);
    tasksByAgent.set(task.agentId, list);
  }

  const agents: TrackerAgent[] = members
    .map((agent) => {
      const status = rolled.get(agent.id)!;
      const self = own.get(agent.id)!;
      const agentTasks = tasksByAgent.get(agent.id) ?? [];
      return {
        id: agent.id,
        parentId: memberIds.has(agent.parentId ?? "") ? agent.parentId : null,
        rootId,
        title: agent.title,
        summary: agent.summary,
        engine: agent.engine,
        runStartedAt: agent.runStartedAt,
        status: status.status,
        stuckReason: status.status === "stuck" ? status.reason : null,
        detail: self.status === "stuck" ? self.detail : null,
        attentionAnchor: self.status === "stuck" ? self.anchor : null,
        openTasks: agentTasks.filter((task) => task.status !== "done").length,
        runningTasks: agentTasks.filter((task) => task.status === "running").length,
        stuckTasks: agentTasks.filter((task) => task.status === "stuck").length,
        childCount: children.get(agent.id)?.length ?? 0,
        startAnchor: agent.startAnchor,
        updatedAt: agent.updatedAt,
      };
    })
    .toSorted(
      (a, b) =>
        Number(b.id === rootId) - Number(a.id === rootId) ||
        state.agents[a.id]!.createdAt.localeCompare(state.agents[b.id]!.createdAt) ||
        a.id.localeCompare(b.id),
    );

  return { rootId, agents, tasks };
}
