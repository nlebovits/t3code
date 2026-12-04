import { describe, expect, it } from "vite-plus/test";

import {
  applyEvent,
  emptyLedger,
  familyView,
  rootOf,
  rootViews,
  STOPPED_WITH_OPEN_TASK,
  trackerTaskId,
  type TrackerEvent,
} from "./ledger.ts";

const at = (minute: number) => `2026-12-04T10:${String(minute).padStart(2, "0")}:00.000Z`;

function ledgerFrom(events: ReadonlyArray<TrackerEvent>) {
  const state = emptyLedger();
  for (const event of events) applyEvent(state, event);
  return state;
}

const root: TrackerEvent = {
  type: "agent.seen",
  agentId: "t-root",
  parentId: null,
  title: "ci-triage",
  at: at(0),
};

function spawn(
  subagentId: string,
  status: Extract<TrackerEvent, { type: "subagent.updated" }>["status"],
  overrides: Partial<Extract<TrackerEvent, { type: "subagent.updated" }>> = {},
): TrackerEvent {
  return {
    type: "subagent.updated",
    subagentId,
    parentAgentId: "t-root",
    parentNodeId: "n-root-turn",
    childAgentId: `t-${subagentId}`,
    title: `audit ${subagentId}`,
    prompt: `Audit ${subagentId} CI`,
    status,
    progress: null,
    result: null,
    engine: "claudeAgent",
    at: at(1),
    ...overrides,
  };
}

describe("plan tasks", () => {
  it("creates one task per step with a start anchor", () => {
    const state = ledgerFrom([
      root,
      {
        type: "plan.updated",
        agentId: "t-root",
        entryId: "item-todo-1",
        steps: [
          { id: "todo-0", text: "Audit nlebovits", status: "running" },
          { id: "todo-1", text: "Audit portolan-sdi", status: "pending" },
        ],
        at: at(2),
      },
    ]);
    const view = familyView(state, "t-root");
    expect(view.tasks.map((task) => [task.title, task.status])).toEqual([
      ["Audit nlebovits", "running"],
      ["Audit portolan-sdi", "not_started"],
    ]);
    expect(view.tasks[0]!.anchors).toEqual([
      { agentId: "t-root", entryId: "item-todo-1", status: "running", at: at(2) },
    ]);
  });

  it("anchors each status change and keeps identity when TodoWrite reorders steps", () => {
    const state = ledgerFrom([
      root,
      {
        type: "plan.updated",
        agentId: "t-root",
        entryId: "item-todo-1",
        steps: [
          { id: "todo-0", text: "Audit nlebovits", status: "running" },
          { id: "todo-1", text: "Audit portolan-sdi", status: "pending" },
        ],
        at: at(2),
      },
      {
        type: "plan.updated",
        agentId: "t-root",
        entryId: "item-todo-2",
        steps: [
          { id: "todo-0", text: "Audit portolan-sdi", status: "running" },
          { id: "todo-1", text: "Audit  nlebovits", status: "completed" },
        ],
        at: at(5),
      },
    ]);
    const view = familyView(state, "t-root");
    expect(view.tasks).toHaveLength(2);
    const first = view.tasks.find((task) => task.title.includes("nlebovits"))!;
    expect(first.status).toBe("done");
    expect(first.anchors.map((anchor) => [anchor.entryId, anchor.status])).toEqual([
      ["item-todo-1", "running"],
      ["item-todo-2", "done"],
    ]);
  });

  it("drops unfinished TodoWrite steps a newer list leaves out, and keeps finished ones", () => {
    const state = ledgerFrom([
      root,
      {
        type: "plan.updated",
        agentId: "t-root",
        entryId: "item-todo-1",
        steps: [
          { id: "todo-0", text: "Old step", status: "pending" },
          { id: "todo-1", text: "Done step", status: "completed" },
        ],
        at: at(2),
      },
      {
        type: "plan.updated",
        agentId: "t-root",
        entryId: "item-todo-2",
        steps: [{ id: "todo-0", text: "New step", status: "pending" }],
        at: at(3),
      },
    ]);
    expect(familyView(state, "t-root").tasks.map((task) => task.title)).toEqual([
      "Done step",
      "New step",
    ]);
  });

  it("merges TaskCreate steps by native ID across per-turn lists", () => {
    const state = ledgerFrom([
      root,
      {
        type: "plan.updated",
        agentId: "t-root",
        entryId: "item-a",
        steps: [{ id: "task-1", text: "Fix firms-catalog", status: "running" }],
        at: at(2),
      },
      {
        type: "plan.updated",
        agentId: "t-root",
        entryId: "item-b",
        steps: [{ id: "task-2", text: "Fix unosat", status: "pending" }],
        at: at(3),
      },
    ]);
    expect(familyView(state, "t-root").tasks.map((task) => task.title)).toEqual([
      "Fix firms-catalog",
      "Fix unosat",
    ]);
  });

  it("ignores a replayed update", () => {
    const event: TrackerEvent = {
      type: "plan.updated",
      agentId: "t-root",
      entryId: "item-todo-1",
      steps: [{ id: "todo-0", text: "Audit", status: "running" }],
      at: at(2),
    };
    const once = ledgerFrom([root, event]);
    const twice = ledgerFrom([root, event, event]);
    expect(familyView(twice, "t-root")).toEqual(familyView(once, "t-root"));
  });
});

describe("subagents", () => {
  it("adds a child agent and a spawn task anchored to the parent's subagent row", () => {
    const state = ledgerFrom([
      root,
      spawn("a", "running"),
      {
        type: "subagent.anchored",
        subagentId: "a",
        parentAgentId: "t-root",
        entryId: "item-sub-a",
        at: at(1),
      },
    ]);
    const view = familyView(state, "t-root");
    expect(view.agents.map((agent) => [agent.id, agent.parentId, agent.status])).toEqual([
      ["t-root", null, "running"],
      ["t-a", "t-root", "running"],
    ]);
    expect(view.agents[1]!.startAnchor?.entryId).toBe("item-sub-a");
    expect(view.agents[0]!.childCount).toBe(1);
    expect(view.tasks).toEqual([
      expect.objectContaining({
        id: "subagent:a",
        agentId: "t-root",
        source: "subagent",
        status: "running",
        childAgentId: "t-a",
        anchors: [{ agentId: "t-root", entryId: "item-sub-a", status: "running", at: at(1) }],
      }),
    ]);
  });

  it("maps subagent states to the four statuses", () => {
    const cases = [
      ["idle", "not_started", null],
      ["pending", "not_started", null],
      ["running", "running", null],
      ["waiting", "stuck", "waiting_on_user"],
      ["failed", "stuck", "failed"],
      ["interrupted", "stuck", "failed"],
      ["completed", "done", null],
      ["cancelled", "done", null],
    ] as const;
    for (const [native, status, reason] of cases) {
      const view = familyView(ledgerFrom([root, spawn("a", native)]), "t-root");
      expect([native, view.tasks[0]!.status, view.tasks[0]!.stuckReason]).toEqual([
        native,
        status,
        reason,
      ]);
    }
  });

  it("nests by parent node even when the child thread points at the root thread", () => {
    const state = ledgerFrom([
      root,
      spawn("a", "running"),
      { type: "agent.seen", agentId: "t-b", parentId: "t-root", title: "b", at: at(1) },
      spawn("b", "running", { parentNodeId: "a", parentAgentId: "t-root" }),
      { type: "agent.seen", agentId: "t-b", parentId: "t-root", title: "b", at: at(2) },
      {
        type: "subagent.anchored",
        subagentId: "b",
        parentAgentId: "t-root",
        entryId: "item-sub-b",
        at: at(2),
      },
    ]);
    const view = familyView(state, "t-root");
    // The row for a nested spawn sits in the chat that recorded it, not in the owner's chat.
    expect(view.tasks.find((task) => task.id === "subagent:b")!.anchors).toEqual([
      { agentId: "t-root", entryId: "item-sub-b", status: "running", at: at(2) },
    ]);
    expect(view.agents.find((agent) => agent.id === "t-b")!.startAnchor?.agentId).toBe("t-root");
    expect(view.agents.find((agent) => agent.id === "t-b")!.parentId).toBe("t-a");
    expect(view.tasks.find((task) => task.id === "subagent:b")!.agentId).toBe("t-a");
  });

  it("rolls a stuck grandchild up to its parent task, its parent agent, and the root", () => {
    const state = ledgerFrom([
      root,
      {
        type: "run.updated",
        agentId: "t-root",
        runId: "r1",
        status: "completed",
        entryId: "m1",
        at: at(1),
      },
      spawn("a", "running"),
      spawn("b", "running", { parentNodeId: "a" }),
      {
        type: "request.anchored",
        agentId: "t-b",
        requestId: "req-1",
        entryId: "item-ask",
        at: at(3),
      },
      {
        type: "request.updated",
        agentId: "t-b",
        ownerKey: null,
        requestId: "req-1",
        kind: "user_input",
        open: true,
        at: at(3),
      },
    ]);
    const view = familyView(state, "t-root");
    const byId = new Map(view.agents.map((agent) => [agent.id, agent]));
    expect(byId.get("t-b")).toMatchObject({
      status: "stuck",
      stuckReason: "waiting_on_user",
      detail: "user_input",
      attentionAnchor: { agentId: "t-b", entryId: "item-ask" },
    });
    expect(byId.get("t-a")).toMatchObject({ status: "stuck", attentionAnchor: null });
    expect(byId.get("t-root")).toMatchObject({ status: "stuck", stuckReason: "waiting_on_user" });
    expect(view.tasks.find((task) => task.id === "subagent:a")).toMatchObject({
      status: "stuck",
      stuckReason: "waiting_on_user",
    });
    expect(byId.get("t-a")!.stuckTasks).toBe(1);

    applyEvent(state, {
      type: "request.updated",
      agentId: "t-b",
      ownerKey: null,
      requestId: "req-1",
      kind: "user_input",
      open: false,
      at: at(4),
    });
    expect(familyView(state, "t-root").agents[0]!.status).toBe("running");
  });

  it("charges a request the root chat shows to the subagent whose node it hangs from", () => {
    const state = ledgerFrom([
      root,
      spawn("a", "running"),
      { type: "alias", key: "node:req-node", target: "a", at: at(1) },
      {
        type: "request.anchored",
        agentId: "t-root",
        requestId: "req-2",
        entryId: "item-approve",
        at: at(2),
      },
      {
        type: "request.updated",
        agentId: "t-root",
        ownerKey: "node:req-node",
        requestId: "req-2",
        kind: "command",
        open: true,
        at: at(2),
      },
    ]);
    const view = familyView(state, "t-root");
    expect(view.agents.find((agent) => agent.id === "t-a")).toMatchObject({
      status: "stuck",
      detail: "command",
      attentionAnchor: { agentId: "t-root", entryId: "item-approve" },
    });
    expect(view.agents[0]).toMatchObject({ id: "t-root", status: "stuck", attentionAnchor: null });

    applyEvent(state, { type: "agent.removed", agentId: "t-a", at: at(3) });
    expect(state.aliases).toEqual({});
    expect(state.requests).toEqual({});
  });

  it("keeps a finished spawn done when its child agent has no run", () => {
    const view = familyView(
      ledgerFrom([root, spawn("a", "completed", { result: "6 of 16 failing" })]),
      "t-root",
    );
    expect(view.tasks[0]).toMatchObject({ status: "done", detail: "6 of 16 failing" });
  });
});

describe("runs and errors", () => {
  it("marks a failed run stuck with the error text and anchor, and clears it on the next run", () => {
    const state = ledgerFrom([
      root,
      {
        type: "run.updated",
        agentId: "t-root",
        runId: "r1",
        status: "running",
        entryId: "m1",
        at: at(1),
      },
      { type: "agent.engine", agentId: "t-root", engine: "claudeAgent", at: at(1) },
      {
        type: "error.reported",
        agentId: "t-root",
        entryId: "item-err",
        message: "usage limit reached",
        at: at(2),
      },
      {
        type: "run.updated",
        agentId: "t-root",
        runId: "r1",
        status: "failed",
        entryId: "m1",
        at: at(2),
      },
    ]);
    expect(familyView(state, "t-root").agents[0]).toMatchObject({
      status: "stuck",
      stuckReason: "failed",
      detail: "usage limit reached",
      engine: "claudeAgent",
      attentionAnchor: { entryId: "item-err" },
    });
    applyEvent(state, {
      type: "run.updated",
      agentId: "t-root",
      runId: "r2",
      status: "running",
      entryId: "m2",
      at: at(3),
    });
    expect(familyView(state, "t-root").agents[0]).toMatchObject({
      status: "running",
      detail: null,
    });
  });
});

function run(
  runId: string,
  status: Extract<TrackerEvent, { type: "run.updated" }>["status"],
  minute: number,
): TrackerEvent {
  return {
    type: "run.updated",
    agentId: "t-root",
    runId,
    status,
    entryId: `m-${runId}`,
    at: at(minute),
  };
}

function plan(
  steps: Extract<TrackerEvent, { type: "plan.updated" }>["steps"],
  minute: number,
): TrackerEvent {
  return {
    type: "plan.updated",
    agentId: "t-root",
    entryId: `item-todo-${minute}`,
    steps,
    at: at(minute),
  };
}

function proposed(
  key: string,
  overrides: Partial<Extract<TrackerEvent, { type: "task.proposed" }>> = {},
): TrackerEvent {
  return {
    type: "task.proposed",
    agentId: "t-root",
    key,
    title: `Do ${key}`,
    entryId: "msg-assistant-1",
    link: null,
    done: false,
    at: at(10),
    ...overrides,
  };
}

describe("run timing", () => {
  it("starts the clock when a run becomes active and stops it when the run ends", () => {
    const state = ledgerFrom([root, run("r1", "queued", 1), run("r1", "running", 2)]);
    expect(familyView(state, "t-root").agents[0]!.runStartedAt).toBe(at(1));
    applyEvent(state, run("r1", "completed", 5));
    expect(familyView(state, "t-root").agents[0]!.runStartedAt).toBeNull();
    applyEvent(state, run("r2", "running", 7));
    expect(familyView(state, "t-root").agents[0]!.runStartedAt).toBe(at(7));
  });

  it("counts the agent's own running tasks", () => {
    const state = ledgerFrom([
      root,
      run("r1", "running", 1),
      plan(
        [
          { id: "todo-0", text: "Audit nlebovits", status: "running" },
          { id: "todo-1", text: "Audit portolan-sdi", status: "pending" },
        ],
        2,
      ),
      spawn("a", "running"),
    ]);
    expect(familyView(state, "t-root").agents[0]).toMatchObject({ openTasks: 3, runningTasks: 2 });
  });
});

describe("stopped short", () => {
  const openPlan = plan(
    [
      { id: "todo-0", text: "Audit nlebovits", status: "completed" },
      { id: "todo-1", text: "Audit portolan-sdi", status: "running" },
      { id: "todo-2", text: "Write the report", status: "pending" },
    ],
    2,
  );

  it("blocks the agent's open plan steps when its run ends, and leaves finished work alone", () => {
    const state = ledgerFrom([root, run("r1", "running", 1), openPlan, spawn("a", "running")]);
    applyEvent(state, run("r1", "completed", 5));
    const view = familyView(state, "t-root");
    expect(
      view.tasks.map((task) => [task.title, task.status, task.stuckReason, task.detail]),
    ).toEqual([
      ["audit a", "running", null, null],
      ["Audit nlebovits", "done", null, null],
      ["Audit portolan-sdi", "stuck", "blocked", STOPPED_WITH_OPEN_TASK],
      ["Write the report", "stuck", "blocked", STOPPED_WITH_OPEN_TASK],
    ]);
    expect(view.agents[0]).toMatchObject({
      status: "stuck",
      stuckReason: "blocked",
      detail: STOPPED_WITH_OPEN_TASK,
      attentionAnchor: { agentId: "t-root", entryId: "item-todo-2", status: "stuck" },
      stuckTasks: 2,
    });
  });

  it("applies after any terminal run status", () => {
    for (const status of ["interrupted", "failed", "cancelled", "rolled_back"] as const) {
      const state = ledgerFrom([root, run("r1", "running", 1), openPlan, run("r1", status, 5)]);
      const task = familyView(state, "t-root").tasks.find((t) => t.title === "Write the report");
      expect(task).toMatchObject({ status: "stuck", detail: STOPPED_WITH_OPEN_TASK });
    }
  });

  it("returns tasks to the status their source gave them when the next run starts", () => {
    const state = ledgerFrom([root, run("r1", "running", 1), openPlan, run("r1", "completed", 5)]);
    applyEvent(state, run("r2", "running", 6));
    const view = familyView(state, "t-root");
    expect(view.tasks.map((task) => [task.title, task.status, task.detail])).toEqual([
      ["Audit nlebovits", "done", null],
      ["Audit portolan-sdi", "running", null],
      ["Write the report", "not_started", null],
    ]);
    expect(view.agents[0]).toMatchObject({ status: "running", detail: null });
  });

  it("lets a later plan fact finish a blocked step", () => {
    const state = ledgerFrom([root, run("r1", "running", 1), openPlan, run("r1", "completed", 5)]);
    applyEvent(
      state,
      plan(
        [
          { id: "todo-0", text: "Audit nlebovits", status: "completed" },
          { id: "todo-1", text: "Audit portolan-sdi", status: "completed" },
          { id: "todo-2", text: "Write the report", status: "completed" },
        ],
        6,
      ),
    );
    const view = familyView(state, "t-root");
    expect(view.tasks.every((task) => task.status === "done")).toBe(true);
    expect(view.agents[0]).toMatchObject({ status: "done", detail: null });
  });

  it("blocks a tracker task the tracker agent finds after the run ended", () => {
    const state = ledgerFrom([root, run("r1", "running", 1), run("r1", "completed", 5)]);
    applyEvent(state, proposed("open-pr"));
    expect(familyView(state, "t-root").tasks[0]).toMatchObject({
      source: "tracker",
      status: "stuck",
      stuckReason: "blocked",
      detail: STOPPED_WITH_OPEN_TASK,
    });
  });
});

describe("tracker agent facts", () => {
  it("sets the agent's summary and ignores a repeat or an unknown agent", () => {
    const state = ledgerFrom([root]);
    const event: TrackerEvent = {
      type: "summary.updated",
      agentId: "t-root",
      summary: "Triaging  CI\nfailures",
      at: at(3),
    };
    expect([...applyEvent(state, event)]).toEqual(["t-root"]);
    expect(familyView(state, "t-root").agents[0]!.summary).toBe("Triaging CI failures");
    expect(applyEvent(state, event).size).toBe(0);
    expect(
      applyEvent(state, { type: "summary.updated", agentId: "t-gone", summary: "x", at: at(4) })
        .size,
    ).toBe(0);
    expect(state.agents["t-gone"]).toBeUndefined();
  });

  it("creates a tracker task anchored where the agent committed to it, with its link", () => {
    const state = ledgerFrom([root, run("r1", "running", 1)]);
    applyEvent(state, proposed("open-pr", { link: "https://github.com/acme/app/pull/7" }));
    const task = familyView(state, "t-root").tasks[0]!;
    expect(task).toMatchObject({
      id: trackerTaskId("t-root", "open-pr"),
      source: "tracker",
      title: "Do open-pr",
      status: "not_started",
      link: "https://github.com/acme/app/pull/7",
      childAgentId: null,
    });
    expect(task.anchors).toEqual([
      { agentId: "t-root", entryId: "msg-assistant-1", status: "not_started", at: at(10) },
    ]);
  });

  it("finishes a tracker task by key, keeps its link, and never reopens it", () => {
    const state = ledgerFrom([
      root,
      run("r1", "running", 1),
      proposed("open-pr", { link: "https://github.com/acme/app/pull/7" }),
      proposed("Open PR", { done: true, entryId: "msg-assistant-2", at: at(11) }),
    ]);
    let task = familyView(state, "t-root").tasks[0]!;
    expect(task).toMatchObject({ status: "done", link: "https://github.com/acme/app/pull/7" });
    expect(task.anchors.map((anchor) => [anchor.entryId, anchor.status])).toEqual([
      ["msg-assistant-1", "not_started"],
      ["msg-assistant-2", "done"],
    ]);
    applyEvent(state, proposed("open-pr", { done: false, at: at(12) }));
    task = familyView(state, "t-root").tasks[0]!;
    expect(task.status).toBe("done");
  });

  it("ignores a proposal for an unknown agent", () => {
    const state = ledgerFrom([root]);
    expect(applyEvent(state, proposed("x", { agentId: "t-gone" })).size).toBe(0);
    expect(Object.keys(state.tasks)).toEqual([]);
  });

  it("gives a long plan step a short title that survives updates until its text changes", () => {
    const longText =
      "Audit every repository in the nlebovits organization for failing CI and summarize";
    const state = ledgerFrom([
      root,
      run("r1", "running", 1),
      {
        type: "plan.updated",
        agentId: "t-root",
        entryId: "item-a",
        steps: [{ id: "task-1", text: longText, status: "running" }],
        at: at(2),
      },
      { type: "task.retitled", taskId: "plan:t-root:task-1", title: "Audit org CI", at: at(3) },
      {
        type: "plan.updated",
        agentId: "t-root",
        entryId: "item-b",
        steps: [{ id: "task-1", text: longText, status: "running" }],
        at: at(4),
      },
    ]);
    expect(familyView(state, "t-root").tasks[0]).toMatchObject({
      title: "Audit org CI",
      status: "running",
      source: "plan",
    });
    applyEvent(state, {
      type: "plan.updated",
      agentId: "t-root",
      entryId: "item-c",
      steps: [{ id: "task-1", text: "Audit only the failing repos", status: "completed" }],
      at: at(5),
    });
    expect(familyView(state, "t-root").tasks[0]).toMatchObject({
      title: "Audit only the failing repos",
      status: "done",
    });
  });

  it("never changes a fact-owned status", () => {
    const state = ledgerFrom([root, spawn("a", "failed", { result: "tests red" })]);
    const before = familyView(state, "t-root").tasks[0]!;
    applyEvent(state, { type: "task.retitled", taskId: "subagent:a", title: "Audit a", at: at(5) });
    applyEvent(state, { type: "task.retitled", taskId: "missing", title: "x", at: at(5) });
    const after = familyView(state, "t-root").tasks[0]!;
    expect(after).toEqual({ ...before, title: "Audit a" });
  });
});

describe("removal and roots", () => {
  it("lists each root agent's rolled-up row, and only the roots asked for", () => {
    const state = ledgerFrom([
      root,
      spawn("a", "waiting"),
      { type: "agent.seen", agentId: "t-other", parentId: null, title: "docs", at: at(2) },
    ]);
    const all = rootViews(state);
    expect([...all.keys()].toSorted()).toEqual(["t-other", "t-root"]);
    expect(all.get("t-root")).toEqual(familyView(state, "t-root").agents[0]);
    expect(all.get("t-root")).toMatchObject({ status: "stuck", childCount: 1 });
    expect([...rootViews(state, new Set(["t-other", "t-a"])).keys()]).toEqual(["t-other"]);
  });

  it("removes a deleted agent with its descendants and their tasks", () => {
    const state = ledgerFrom([
      root,
      spawn("a", "running"),
      spawn("b", "running", { parentNodeId: "a" }),
    ]);
    applyEvent(state, { type: "agent.removed", agentId: "t-a", at: at(9) });
    const view = familyView(state, "t-root");
    expect(view.agents.map((agent) => agent.id)).toEqual(["t-root"]);
    expect(view.tasks).toEqual([]);
  });

  it("re-roots a family when a parent link arrives late", () => {
    const state = ledgerFrom([
      { type: "plan.updated", agentId: "t-child", entryId: "e", steps: [], at: at(0) },
      root,
    ]);
    expect(rootOf(state, "t-child")).toBe("t-child");
    const touched = applyEvent(state, {
      type: "agent.seen",
      agentId: "t-child",
      parentId: "t-root",
      title: null,
      at: at(1),
    });
    expect([...touched].toSorted()).toEqual(["t-child", "t-root"]);
    expect(rootOf(state, "t-child")).toBe("t-root");
  });

  it("refuses a parent link that would form a cycle", () => {
    const state = ledgerFrom([
      root,
      { type: "agent.seen", agentId: "t-child", parentId: "t-root", title: null, at: at(1) },
      { type: "agent.seen", agentId: "t-root", parentId: "t-child", title: null, at: at(2) },
    ]);
    expect(rootOf(state, "t-child")).toBe("t-root");
  });

  it("survives a JSON round trip", () => {
    const state = ledgerFrom([root, spawn("a", "waiting")]);
    const restored = JSON.parse(JSON.stringify(state));
    expect(familyView(restored, "t-root")).toEqual(familyView(state, "t-root"));
  });
});
