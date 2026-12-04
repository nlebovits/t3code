import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";

/**
 * The task ledger the tracker derives from orchestration events. IDs are plain
 * strings so adapters for sessions T3 Code did not start can feed the same ledger.
 */
export const TrackerStatus = Schema.Literals(["not_started", "running", "stuck", "done"]);
export type TrackerStatus = typeof TrackerStatus.Type;

export const TrackerStuckReason = Schema.Literals(["waiting_on_user", "blocked", "failed"]);
export type TrackerStuckReason = typeof TrackerStuckReason.Type;

/** A chat entry (`messageId ?? turnItemId`) where something about a task happened. */
export const TrackerAnchor = Schema.Struct({
  agentId: Schema.String,
  entryId: Schema.String,
  status: TrackerStatus,
  at: Schema.String,
});
export type TrackerAnchor = typeof TrackerAnchor.Type;

export const TrackerTask = Schema.Struct({
  id: Schema.String,
  agentId: Schema.String,
  /** `tracker` tasks come from the background tracker agent reading the chat. */
  source: Schema.Literals(["plan", "subagent", "tracker"]),
  title: Schema.String,
  status: TrackerStatus,
  stuckReason: Schema.NullOr(TrackerStuckReason),
  detail: Schema.NullOr(Schema.String),
  childAgentId: Schema.NullOr(Schema.String),
  /** A URL the task produced or points at, such as a pull request. */
  link: Schema.NullOr(Schema.String),
  anchors: Schema.Array(TrackerAnchor),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type TrackerTask = typeof TrackerTask.Type;

export const TrackerAgent = Schema.Struct({
  id: Schema.String,
  parentId: Schema.NullOr(Schema.String),
  rootId: Schema.String,
  title: Schema.NullOr(Schema.String),
  /** One line on what the agent is doing, written by the background tracker agent. */
  summary: Schema.NullOr(Schema.String),
  engine: Schema.NullOr(Schema.String),
  /** When the agent's current run started. Null while no run is active. */
  runStartedAt: Schema.NullOr(Schema.String),
  /** Rolled up over the agent's own state, its tasks, and its descendants. */
  status: TrackerStatus,
  stuckReason: Schema.NullOr(TrackerStuckReason),
  /** Why the agent itself is stuck: the error text or the kind of open request. */
  detail: Schema.NullOr(Schema.String),
  /** The entry in this agent's chat that explains its own stuck state. */
  attentionAnchor: Schema.NullOr(TrackerAnchor),
  openTasks: Schema.Number,
  runningTasks: Schema.Number,
  stuckTasks: Schema.Number,
  childCount: Schema.Number,
  /** Where the parent's chat started this agent. Null for root agents. */
  startAnchor: Schema.NullOr(TrackerAnchor),
  updatedAt: Schema.String,
});
export type TrackerAgent = typeof TrackerAgent.Type;

/** One root agent and every agent below it, with their tasks. */
export const TrackerFamily = Schema.Struct({
  rootId: Schema.String,
  agents: Schema.Array(TrackerAgent),
  tasks: Schema.Array(TrackerTask),
});
export type TrackerFamily = typeof TrackerFamily.Type;

export const TrackerSubscribeFamilyInput = Schema.Struct({
  /** Any thread in the family; the server resolves its root. */
  threadId: ThreadId,
});
export type TrackerSubscribeFamilyInput = typeof TrackerSubscribeFamilyInput.Type;

/** Every root agent the tracker knows, for the session list. */
export const TrackerRoots = Schema.Struct({
  agents: Schema.Array(TrackerAgent),
});
export type TrackerRoots = typeof TrackerRoots.Type;

export const TrackerSubscribeRootsInput = Schema.Struct({});
export type TrackerSubscribeRootsInput = typeof TrackerSubscribeRootsInput.Type;

export const TRACKER_WS_METHODS = {
  subscribeFamily: "tracker.subscribeFamily",
  subscribeRoots: "tracker.subscribeRoots",
} as const;
