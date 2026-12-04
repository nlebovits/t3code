import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderDriverKind, type ThreadId, type TrackerFamily } from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { readProviderReplayTranscript } from "@t3tools/provider-testing/replayTranscript";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import * as ServerConfig from "../config.ts";
import { ClaudeOrchestratorReplayHarness } from "../orchestration-v2/Adapters/ClaudeAdapterV2.testkit.ts";
import { provideDeterministicTestRuntime } from "../orchestration-v2/testkit/DeterministicRuntime.ts";
import { claudeNestedSubagentModelInput } from "../orchestration-v2/testkit/fixtures/claude_nested_subagent_model/input.ts";
import {
  CLAUDE_MODEL_SELECTION,
  materializeFixtureInput,
} from "../orchestration-v2/testkit/fixtures/shared.ts";
import { runOrchestratorV2Scenario } from "../orchestration-v2/testkit/OrchestratorScenario.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import { materializeReplayTranscriptRuntimeInstructions } from "../orchestration-v2/testkit/ReplayRuntimeInstructions.ts";
import * as TrackerAgent from "./TrackerAgent.ts";
import type { TrackerAgentInput } from "./trackerAgentPrompt.ts";
import * as TrackerService from "./TrackerService.ts";

const CLAUDE = ProviderDriverKind.make("claudeAgent");

const nestedSubagentScenario = Effect.gen(function* () {
  const raw = yield* readProviderReplayTranscript(
    new URL(
      "../orchestration-v2/testkit/fixtures/claude_nested_subagent_model/claude_transcript.ndjson",
      import.meta.url,
    ),
  ).pipe(Effect.provide(NodeServices.layer));
  const transcript = yield* ClaudeOrchestratorReplayHarness.decodeTranscript(
    materializeReplayTranscriptRuntimeInstructions(raw, {
      driver: CLAUDE,
      model: CLAUDE_MODEL_SELECTION.model,
    }),
  );
  const materialized = yield* materializeFixtureInput({
    scenario: "claude_nested_subagent_model",
    fixtureInput: claudeNestedSubagentModelInput(),
    driver: CLAUDE,
    modelSelection: CLAUDE_MODEL_SELECTION,
  }).pipe(Effect.provide(IdAllocator.layer), provideDeterministicTestRuntime);
  return {
    name: "tracker/claude_nested_subagent_model",
    transcript,
    commands: materialized.commands,
    steps: materialized.steps,
    projectionThreadIds: materialized.projectionThreadIds,
  };
});

const settled = (family: TrackerFamily) =>
  family.agents.length === 3 && family.agents.every((agent) => agent.status === "done");

const silentAgent = TrackerAgent.TrackerAgent.of({
  generate: () => Effect.succeed({ summary: "", tasks: [], retitles: [] }),
});

/** A tracker built for one call, with `agent` standing in for the model. */
const freshTracker = (baseDir: string, agent: TrackerAgent.TrackerAgent["Service"] = silentAgent) =>
  Layer.effect(TrackerService.TrackerService, TrackerService.make).pipe(
    Layer.provide(Layer.succeed(TrackerAgent.TrackerAgent, agent)),
    Layer.provide(ServerConfig.layerTest(process.cwd(), baseDir)),
  );

const firstFamily = (threadId: ThreadId, matches: (family: TrackerFamily) => boolean) =>
  Effect.gen(function* () {
    const tracker = yield* TrackerService.TrackerService;
    return yield* tracker
      .subscribeFamily(threadId)
      .pipe(Stream.filter(matches), Stream.runHead, Effect.map(Option.getOrThrow));
  });

/** The first view of `threadId`'s family that matches, from a tracker built for this call only. */
const familyFromFreshTracker = (
  baseDir: string,
  threadId: ThreadId,
  matches: (family: TrackerFamily) => boolean,
) => firstFamily(threadId, matches).pipe(Effect.provide(freshTracker(baseDir)));

describe("TrackerService", () => {
  it.effect("builds the nested subagent tree from a replayed Claude run", () =>
    Effect.gen(function* () {
      const scenario = yield* nestedSubagentScenario;
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-tracker-" });
      yield* Effect.gen(function* () {
        const result = yield* runOrchestratorV2Scenario(scenario);
        const projections = [...result.projections.values()];
        const root = projections.find(
          (projection) => projection.thread.lineage.parentThreadId === null,
        );
        assert.isDefined(root);

        const family = yield* familyFromFreshTracker(baseDir, root.thread.id, settled);
        const rootAgent = family.agents[0];
        assert.isDefined(rootAgent);
        assert.equal(rootAgent.id, root.thread.id);
        assert.isNull(rootAgent.parentId);
        assert.equal(rootAgent.engine, "claudeAgent");
        const outer = family.agents.find((agent) => agent.parentId === rootAgent.id);
        assert.isDefined(outer);
        // Claude points the nested thread at the root; the tracker nests it by subagent node.
        const nested = family.agents.find((agent) => agent.parentId === outer.id);
        assert.isDefined(nested);
        assert.equal(rootAgent.childCount, 1);
        assert.equal(outer.childCount, 1);
        assert.equal(outer.engine, "claudeAgent");

        assert.lengthOf(family.tasks, 2);
        const outerTask = family.tasks.find((task) => task.childAgentId === outer.id);
        const nestedTask = family.tasks.find((task) => task.childAgentId === nested.id);
        assert.isDefined(outerTask);
        assert.isDefined(nestedTask);
        assert.equal(outerTask.agentId, rootAgent.id);
        assert.equal(nestedTask.agentId, outer.id);
        assert.equal(outerTask.status, "done");
        assert.equal(nestedTask.status, "done");

        // Every anchor names a real row in the chat it points at.
        const entriesOf = (threadId: string) => {
          const projection = projections.find((candidate) => candidate.thread.id === threadId);
          return new Set<string>([
            ...(projection?.turnItems.map((item) => item.id) ?? []),
            ...(projection?.messages.map((message) => message.id) ?? []),
          ]);
        };
        assert.isNotEmpty(outerTask.anchors);
        for (const anchor of [...outerTask.anchors, ...nestedTask.anchors]) {
          assert.isTrue(
            entriesOf(anchor.agentId).has(anchor.entryId),
            `anchor ${anchor.entryId} is not in ${anchor.agentId}`,
          );
        }
        assert.equal(outer.startAnchor?.agentId, rootAgent.id);
        assert.equal(outer.startAnchor?.entryId, outerTask.anchors[0]!.entryId);
      }).pipe(
        Effect.provide(
          ProviderReplayHarness.layerProviderReplay(scenario, ClaudeOrchestratorReplayHarness),
        ),
        provideDeterministicTestRuntime,
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it.effect(
    "restores the ledger from its file after a restart, and rebuilds an unreadable one",
    () =>
      Effect.gen(function* () {
        const scenario = yield* nestedSubagentScenario;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-tracker-" });
        yield* Effect.gen(function* () {
          const result = yield* runOrchestratorV2Scenario(scenario);
          const root = [...result.projections.values()].find(
            (projection) => projection.thread.lineage.parentThreadId === null,
          );
          assert.isDefined(root);
          const before = yield* familyFromFreshTracker(baseDir, root.thread.id, settled);

          const config = yield* ServerConfig.ServerConfig.pipe(
            Effect.provide(ServerConfig.layerTest(process.cwd(), baseDir)),
          );
          const ledgerFile = path.join(config.stateDir, "tracker", "ledger.json");
          const saved = JSON.parse(yield* fileSystem.readFileString(ledgerFile));
          assert.isAbove(saved.cursor, 0);

          // The restored service answers at once: its first view is already complete.
          const restored = yield* familyFromFreshTracker(baseDir, root.thread.id, () => true);
          assert.deepEqual(restored, before);

          yield* fileSystem.writeFileString(ledgerFile, "{ not json");
          const rebuilt = yield* familyFromFreshTracker(baseDir, root.thread.id, settled);
          assert.deepEqual(rebuilt, before);
        }).pipe(
          Effect.provide(
            ProviderReplayHarness.layerProviderReplay(scenario, ClaudeOrchestratorReplayHarness),
          ),
          provideDeterministicTestRuntime,
        );
      }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it.effect("records what the tracker agent reads in a finished run", () =>
    Effect.gen(function* () {
      const scenario = yield* nestedSubagentScenario;
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-tracker-" });
      yield* Effect.gen(function* () {
        const result = yield* runOrchestratorV2Scenario(scenario);
        const projections = [...result.projections.values()];
        const root = projections.find(
          (projection) => projection.thread.lineage.parentThreadId === null,
        );
        assert.isDefined(root);
        const rootEntries = new Set<string>([
          ...root.turnItems.map((item) => item.id),
          ...root.messages.map((message) => message.id),
        ]);

        const inputs: TrackerAgentInput[] = [];
        const fakeAgent = TrackerAgent.TrackerAgent.of({
          generate: (input) =>
            Effect.sync(() => {
              inputs.push(input);
              const entry =
                input.entries.find((candidate) => candidate.kind === "assistant") ??
                input.entries[0]!;
              return {
                summary: "Ran the **nested** audit\nand reported back",
                tasks: [
                  {
                    key: "open-pr",
                    title: "Open a PR for the audit fixes",
                    entryId: entry.id,
                    link: "https://github.com/acme/app/pull/7",
                    done: false,
                  },
                  {
                    key: "ghost",
                    title: "Invented work",
                    entryId: "not-an-entry",
                    link: null,
                    done: false,
                  },
                ],
                retitles: [{ taskId: "not-a-task", title: "Nothing" }],
              };
            }),
        });

        yield* Effect.gen(function* () {
          const tracker = yield* TrackerService.TrackerService;
          yield* firstFamily(root.thread.id, settled);
          // The read waits out the debounce after the run ends.
          assert.lengthOf(inputs, 0);
          yield* TestClock.adjust("1 minute");
          const family = yield* firstFamily(
            root.thread.id,
            (candidate) => candidate.agents[0]?.summary !== null,
          );

          const input = inputs.find((candidate) => candidate.agentId === root.thread.id);
          assert.isDefined(input);
          assert.equal(input.entries[0]?.kind, "user");
          for (const entry of input.entries) {
            assert.isTrue(rootEntries.has(entry.id), `entry ${entry.id} is not in the root chat`);
          }

          const rootAgent = family.agents[0]!;
          assert.equal(rootAgent.summary, "Ran the nested audit and reported back");
          assert.isNull(rootAgent.runStartedAt);
          const trackerTasks = family.tasks.filter((task) => task.source === "tracker");
          assert.lengthOf(trackerTasks, 1);
          const task = trackerTasks[0]!;
          assert.equal(task.agentId, root.thread.id);
          assert.equal(task.title, "Open a PR for the audit fixes");
          assert.equal(task.link, "https://github.com/acme/app/pull/7");
          assert.isTrue(rootEntries.has(task.anchors[0]!.entryId));
          // Found after the run ended, so the agent stopped with it open.
          assert.equal(task.status, "stuck");
          assert.equal(task.detail, "stopped_with_open_task");

          const roots = yield* tracker
            .subscribeRoots()
            .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
          assert.deepEqual(
            roots.agents.map((agent) => agent.id),
            [root.thread.id],
          );
          assert.deepEqual(roots.agents[0], rootAgent);
        }).pipe(Effect.provide(freshTracker(baseDir, fakeAgent)));
      }).pipe(
        Effect.provide(
          ProviderReplayHarness.layerProviderReplay(scenario, ClaudeOrchestratorReplayHarness),
        ),
        provideDeterministicTestRuntime,
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );
});
