import { assert, describe, it } from "@effect/vitest";
import type { OrchestrationV2ThreadProjection, TrackerFamily } from "@t3tools/contracts";
import { materializeReplayTranscriptWorkspace } from "@t3tools/provider-testing/replayTranscript";
import { applyEvent, emptyLedger, familyView, rootOf } from "@t3tools/tracker";
import * as Effect from "effect/Effect";

import { CodexOrchestratorReplayHarness } from "../orchestration-v2/Adapters/CodexAdapterV2.testkit.ts";
import type { OrchestratorV2ScenarioResult } from "../orchestration-v2/testkit/OrchestratorScenario.ts";
import {
  findReplayFixture,
  runReplayFixture,
} from "../orchestration-v2/testkit/ProviderReplayFixtures.ts";
import { trackerEventsFromDomainEvent } from "./trackerEvents.ts";

const runCodexFixture = (name: string) => {
  const fixture = findReplayFixture(name);
  const provider = fixture?.providers.find((candidate) => candidate.driver === "codex");
  if (fixture === undefined || provider === undefined) throw new Error(`no codex fixture ${name}`);
  if (provider.recordedScenario !== undefined)
    throw new Error(`${name} replays a renamed recording`);
  return runReplayFixture({
    fixtureName: fixture.name,
    buildInput: fixture.buildInput,
    driver: provider,
    harness: CodexOrchestratorReplayHarness,
    materializeWorkspace: (transcript, workspace) =>
      Effect.succeed(materializeReplayTranscriptWorkspace(transcript, workspace)),
  });
};

function rootProjection(result: OrchestratorV2ScenarioResult): OrchestrationV2ThreadProjection {
  const root = [...result.projections.values()].find(
    (projection) => projection.thread.lineage.parentThreadId === null,
  );
  if (root === undefined) throw new Error("scenario has no root thread");
  return root;
}

/** Folds the run's persisted events into a ledger, keeping the root family's view after each. */
function replayLedger(result: OrchestratorV2ScenarioResult, rootId: string) {
  const ledger = emptyLedger();
  const views: TrackerFamily[] = [];
  for (const event of result.domainEvents) {
    for (const fact of trackerEventsFromDomainEvent(event)) applyEvent(ledger, fact);
    views.push(familyView(ledger, rootOf(ledger, rootId)));
  }
  return { ledger, views, final: familyView(ledger, rootId) };
}

function entriesOf(result: OrchestratorV2ScenarioResult, threadId: string): ReadonlySet<string> {
  const projection = [...result.projections.values()].find(
    (candidate) => candidate.thread.id === threadId,
  );
  return new Set([
    ...(projection?.turnItems.map((item) => item.id) ?? []),
    ...(projection?.messages.map((message) => message.id) ?? []),
  ]);
}

function assertAnchorsResolve(result: OrchestratorV2ScenarioResult, family: TrackerFamily) {
  const anchors = [
    ...family.tasks.flatMap((task) => task.anchors),
    ...family.agents.flatMap((agent) =>
      [agent.startAnchor, agent.attentionAnchor].filter((anchor) => anchor !== null),
    ),
  ];
  for (const anchor of anchors) {
    assert.isTrue(
      entriesOf(result, anchor.agentId).has(anchor.entryId),
      `anchor ${anchor.entryId} is not in ${anchor.agentId}`,
    );
  }
}

describe("tracker events from replayed Codex runs", () => {
  it.effect("turns the plan into tasks anchored to the todo rows", () =>
    Effect.gen(function* () {
      const result = yield* runCodexFixture("todo_list");
      const root = rootProjection(result);
      const { final } = replayLedger(result, root.thread.id);

      const plan = root.turnItems.findLast((item) => item.type === "todo_list");
      assert.isDefined(plan);
      assert.equal(plan.type, "todo_list");
      if (plan.type !== "todo_list") return;
      assert.deepEqual(
        final.tasks.map((task) => task.title).toSorted(),
        plan.steps.map((step) => step.text).toSorted(),
      );
      assert.isTrue(final.tasks.every((task) => task.source === "plan"));
      assert.isTrue(final.tasks.every((task) => task.anchors.length > 0));
      assert.equal(final.agents[0]?.engine, "codex");
      assertAnchorsResolve(result, final);
    }),
  );

  it.effect("rolls a nested child's approval up to the root, then clears it", () =>
    Effect.gen(function* () {
      const result = yield* runCodexFixture("subagent_v2_nested_approval");
      const root = rootProjection(result);
      const { views, final } = replayLedger(result, root.thread.id);

      const depth = (family: TrackerFamily, id: string): number => {
        const agent = family.agents.find((candidate) => candidate.id === id);
        return agent?.parentId == null ? 0 : 1 + depth(family, agent.parentId);
      };
      assert.isAtLeast(Math.max(...final.agents.map((agent) => depth(final, agent.id))), 2);

      const waiting = views.find(
        (view) =>
          view.agents[0]?.status === "stuck" && view.agents[0].stuckReason === "waiting_on_user",
      );
      assert.isDefined(waiting, "the root never showed the child's open approval");
      const asking = waiting.agents.find((agent) => agent.attentionAnchor !== null);
      assert.isDefined(asking);
      assert.notEqual(asking.id, root.thread.id);
      assertAnchorsResolve(result, waiting);

      assert.notEqual(final.agents[0]?.status, "stuck");
      assert.isTrue(final.tasks.every((task) => task.status === "done"));
      assertAnchorsResolve(result, final);
    }),
  );

  it.effect("marks the orchestrator stuck while it asks the user a question", () =>
    Effect.gen(function* () {
      const result = yield* runCodexFixture("plan_questions");
      const root = rootProjection(result);
      const { views } = replayLedger(result, root.thread.id);
      const asking = views.find(
        (view) =>
          view.agents[0]?.stuckReason === "waiting_on_user" &&
          view.agents[0].attentionAnchor !== null,
      );
      assert.isDefined(asking, "the root never showed its open question");
      assert.equal(asking.agents[0]?.detail, "user_input");
      assertAnchorsResolve(result, asking);
    }),
  );
});
