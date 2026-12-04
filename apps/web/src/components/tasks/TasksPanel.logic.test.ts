import type { TrackerAgent, TrackerAnchor, TrackerStatus, TrackerTask } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { agentTasks, latestAnchor, subagentRows } from "./TasksPanel.logic";

const at = "2026-11-06T00:00:00Z";
const agent = (
  id: string,
  parentId: string | null,
  status: TrackerStatus = "running",
): TrackerAgent => ({
  id,
  parentId,
  rootId: "root",
  title: id,
  summary: null,
  engine: null,
  runStartedAt: null,
  status,
  stuckReason: null,
  detail: null,
  attentionAnchor: null,
  openTasks: 0,
  runningTasks: 0,
  stuckTasks: 0,
  childCount: 0,
  startAnchor: null,
  updatedAt: at,
});
const task = (
  id: string,
  agentId: string,
  options: {
    readonly status?: TrackerStatus;
    readonly updatedAt?: string;
    readonly childAgentId?: string;
    readonly anchors?: ReadonlyArray<TrackerAnchor>;
  } = {},
): TrackerTask => ({
  id,
  agentId,
  source: options.childAgentId === undefined ? "plan" : "subagent",
  title: id,
  status: options.status ?? "running",
  stuckReason: null,
  detail: null,
  childAgentId: options.childAgentId ?? null,
  link: null,
  anchors: options.anchors ?? [],
  createdAt: at,
  updatedAt: options.updatedAt ?? at,
});

describe("agentTasks", () => {
  it("keeps only the agent's own tasks, stuck first, then the most recently updated", () => {
    const tasks = agentTasks(
      {
        rootId: "root",
        agents: [agent("root", null), agent("child", "root")],
        tasks: [
          task("old running", "root", { updatedAt: "2026-11-06T01:00:00Z" }),
          task("done", "root", { status: "done", updatedAt: "2026-11-06T09:00:00Z" }),
          task("new running", "root", { updatedAt: "2026-11-06T02:00:00Z" }),
          task("stuck", "root", { status: "stuck" }),
          task("child's task", "child", { status: "stuck" }),
          task("not started", "root", { status: "not_started" }),
        ],
      },
      "root",
    );
    expect(tasks.map((item) => item.id)).toEqual([
      "stuck",
      "new running",
      "old running",
      "not started",
      "done",
    ]);
  });
});

describe("latestAnchor", () => {
  it("is the task's last anchor, or null when it has none", () => {
    const first: TrackerAnchor = { agentId: "root", entryId: "a", status: "running", at };
    const last: TrackerAnchor = { agentId: "root", entryId: "b", status: "done", at };
    expect(latestAnchor(task("t", "root", { anchors: [first, last] }))).toBe(last);
    expect(latestAnchor(task("t", "root"))).toBeNull();
  });
});

describe("subagentRows", () => {
  it("lists direct children stuck first, each with the parent's task that started it", () => {
    const rows = subagentRows(
      {
        rootId: "root",
        agents: [
          agent("root", null),
          agent("first", "root"),
          agent("second", "root", "stuck"),
          agent("nested", "first"),
          agent("third", "root", "done"),
        ],
        tasks: [
          task("spawn first", "root", { childAgentId: "first" }),
          task("spawn second", "root", { childAgentId: "second" }),
          // A task of another agent that names the same child does not count.
          task("spawn third elsewhere", "first", { childAgentId: "third" }),
        ],
      },
      "root",
    );
    expect(rows.map((row) => [row.agent.id, row.task?.id ?? null])).toEqual([
      ["second", "spawn second"],
      ["first", "spawn first"],
      ["third", null],
    ]);
  });
});
