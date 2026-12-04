import {
  RunId,
  ThreadId,
  type OrchestrationV2StoredEvent,
  type TrackerAgent as TrackerAgentRow,
  type TrackerFamily,
  type TrackerRoots,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import {
  LEDGER_VERSION,
  agentRunActive,
  applyEvent,
  emptyLedger,
  familyView,
  rootOf,
  rootViews,
  type LedgerState,
  type TrackerEvent,
} from "@t3tools/tracker";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";
import * as TrackerAgent from "./TrackerAgent.ts";
import { trackerAgentInput, trackerFactsFromReply } from "./trackerAgentPrompt.ts";
import { trackerEventsFromDomainEvent } from "./trackerEvents.ts";

/** How long a burst of events may coalesce before one ledger write. */
const PERSIST_COALESCE = Duration.seconds(1);
const RESTART_DELAY = Duration.seconds(5);
/** Quiet time after a run ends before the tracker agent reads it; a quick follow-up resets it. */
const TRACKER_AGENT_DEBOUNCE = Duration.seconds(5);
/** A run that ended longer ago than this is history being replayed, not work that just stopped. */
const TRACKER_AGENT_LIVE_WINDOW = Duration.minutes(10);

class LedgerFileUnreadable extends Data.TaggedError("LedgerFileUnreadable")<{
  readonly cause: unknown;
}> {}

interface PersistedLedger {
  readonly version: number;
  readonly cursor: number;
  readonly ledger: LedgerState;
}

function decodePersisted(text: string): PersistedLedger | null {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null) return null;
  const version = Reflect.get(value, "version");
  const cursor = Reflect.get(value, "cursor");
  const ledger = Reflect.get(value, "ledger");
  if (version !== LEDGER_VERSION || typeof cursor !== "number" || !Number.isInteger(cursor))
    return null;
  if (typeof ledger !== "object" || ledger === null) return null;
  for (const key of ["agents", "tasks", "subagentAgents", "aliases", "requests"]) {
    const field = Reflect.get(ledger, key);
    if (typeof field !== "object" || field === null) return null;
  }
  return { version, cursor, ledger: ledger as LedgerState };
}

// The ledger is plain JSON data built by this module, so stringifying cannot throw.
const encodeLedgerFile = (file: PersistedLedger): string => JSON.stringify(file);
const encodeRow = (row: TrackerAgentRow): string => JSON.stringify(row);

export class TrackerService extends Context.Service<
  TrackerService,
  {
    /** The family of `threadId` now, then again after each change to it. */
    readonly subscribeFamily: (threadId: ThreadId) => Stream.Stream<TrackerFamily>;
    /** Every root agent now, newest first, then again after each change to one. */
    readonly subscribeRoots: () => Stream.Stream<TrackerRoots>;
  }
>()("t3/tracker/TrackerService") {}

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const eventSink = yield* EventSink.EventSinkV2;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const trackerAgent = yield* TrackerAgent.TrackerAgent;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(config.stateDir, "tracker", "ledger.json");

  const loaded = yield* fileSystem.readFileString(filePath).pipe(
    Effect.flatMap((text) =>
      Effect.try({
        try: () => decodePersisted(text),
        catch: (cause) => new LedgerFileUnreadable({ cause }),
      }),
    ),
    Effect.tap((decoded) =>
      decoded === null
        ? Effect.logWarning("tracker ledger has an old or unknown shape; rebuilding from events")
        : Effect.void,
    ),
    Effect.catch((cause) =>
      fileSystem.exists(filePath).pipe(
        Effect.flatMap((exists) =>
          exists
            ? Effect.logWarning("tracker ledger unreadable; rebuilding from events", { cause })
            : Effect.void,
        ),
        Effect.orElseSucceed(() => undefined),
        Effect.as(null),
      ),
    ),
  );
  const ledger = loaded?.ledger ?? emptyLedger();
  let cursor = loaded?.cursor ?? 0;

  const changes = yield* PubSub.unbounded<ReadonlySet<string>>();
  const persistSignal = yield* Queue.sliding<void>(1);

  const persist = Effect.fn("TrackerService.persist")(function* () {
    const contents = encodeLedgerFile({ version: LEDGER_VERSION, cursor, ledger });
    yield* writeFileStringAtomically({ filePath, contents });
  });

  const agentScope = yield* Effect.scope;
  const agentTimers = yield* FiberMap.make<string>();
  /** Agent → the latest run that ended and still waits for the tracker agent. */
  const pendingRuns = new Map<string, string>();
  const agentsInFlight = new Set<string>();

  // Every fact, from the event log or the tracker agent, lands here.
  const record = Effect.fnUntraced(function* (touched: ReadonlySet<string>) {
    yield* Queue.offer(persistSignal, undefined);
    if (touched.size > 0) yield* PubSub.publish(changes, touched);
  });

  const runTrackerAgent = Effect.fn("TrackerService.runTrackerAgent")(function* (
    agentId: string,
    runId: string,
  ) {
    // Never during a run: the run's own end brings a fresher read.
    if (ledger.agents[agentId] === undefined || agentRunActive(ledger, agentId)) return;
    const threadId = ThreadId.make(agentId);
    const records = yield* orchestrator.getThreadRecords(
      threadId,
      ["runs", "messages", "turnItems"],
      {
        runIds: [RunId.make(runId)],
        messageRunIds: [RunId.make(runId)],
        turnItemRunIds: [RunId.make(runId)],
      },
    );
    const run = records.runs.find((candidate) => candidate.id === runId);
    if (run === undefined) return;
    const messages = records.messages.some((message) => message.id === run.userMessageId)
      ? records.messages
      : [
          ...(yield* orchestrator.getThreadRecords(threadId, ["messages"], {
            messageIds: [run.userMessageId],
          })).messages,
          ...records.messages,
        ];
    const input = trackerAgentInput({
      ledger,
      agentId,
      thread: records.thread,
      run,
      messages,
      turnItems: records.turnItems,
    });
    if (input === null) return;
    const reply = yield* trackerAgent.generate(input);
    const at = DateTime.formatIso(yield* DateTime.now);
    const touched = new Set<string>();
    for (const event of trackerFactsFromReply(input, reply, at)) {
      for (const root of applyEvent(ledger, event)) touched.add(root);
    }
    yield* record(touched);
  });

  // Runs the agent's pending reads one at a time; the empty check and the release are one step.
  const drainAgent = (agentId: string): Effect.Effect<void> =>
    Effect.suspend(() => {
      const runId = pendingRuns.get(agentId);
      if (runId === undefined) {
        agentsInFlight.delete(agentId);
        return Effect.void;
      }
      pendingRuns.delete(agentId);
      return runTrackerAgent(agentId, runId).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logWarning("tracker agent failed; dropping its read", { agentId, cause }),
        ),
        Effect.andThen(drainAgent(agentId)),
      );
    });

  const startAgent = (agentId: string) =>
    Effect.suspend(() => {
      if (agentsInFlight.has(agentId)) return Effect.void;
      agentsInFlight.add(agentId);
      return drainAgent(agentId).pipe(
        Effect.onInterrupt(() => Effect.sync(() => agentsInFlight.delete(agentId))),
        Effect.forkIn(agentScope),
        Effect.asVoid,
      );
    });

  const runEnded = Effect.fnUntraced(function* (agentId: string, runId: string, at: string) {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    if (now - Date.parse(at) > Duration.toMillis(TRACKER_AGENT_LIVE_WINDOW)) return;
    pendingRuns.set(agentId, runId);
    yield* FiberMap.run(
      agentTimers,
      agentId,
      Effect.sleep(TRACKER_AGENT_DEBOUNCE).pipe(Effect.andThen(startAgent(agentId))),
    );
  });

  // Per event: tracing each one would flood spans during catch-up.
  const ingest = Effect.fnUntraced(function* (stored: OrchestrationV2StoredEvent) {
    const touched = new Set<string>();
    const ended: Array<Extract<TrackerEvent, { type: "run.updated" }>> = [];
    for (const event of trackerEventsFromDomainEvent(stored.event)) {
      const wasActive = event.type === "run.updated" && agentRunActive(ledger, event.agentId);
      for (const root of applyEvent(ledger, event)) touched.add(root);
      if (wasActive && event.type === "run.updated" && !agentRunActive(ledger, event.agentId))
        ended.push(event);
    }
    cursor = stored.sequence;
    // Before publishing: a subscriber that sees the run end also sees its read scheduled.
    for (const event of ended) yield* runEnded(event.agentId, event.runId, event.at);
    yield* record(touched);
  });

  const follow = Effect.suspend(() =>
    Stream.runForEach(eventSink.stream({ afterSequence: cursor }), ingest),
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning("tracker event stream stopped; restarting", { cause }),
    ),
    Effect.retry(Schedule.spaced(RESTART_DELAY)),
  );

  const persistLoop = Queue.take(persistSignal).pipe(
    Effect.andThen(Effect.sleep(PERSIST_COALESCE)),
    Effect.andThen(persist()),
    Effect.catchCause((cause) => Effect.logWarning("tracker ledger write failed", { cause })),
    Effect.forever,
  );

  yield* forkParked(follow);
  yield* forkParked(persistLoop);
  yield* Effect.addFinalizer(() =>
    persist().pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("tracker ledger final write failed", { cause }),
      ),
    ),
  );

  const subscribeFamily = (threadId: ThreadId): Stream.Stream<TrackerFamily> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const signal = yield* Queue.sliding<void>(1);
        const subscription = yield* PubSub.subscribe(changes);
        let lastRoot = rootOf(ledger, threadId);
        yield* Effect.forkScoped(
          Stream.runForEach(Stream.fromSubscription(subscription), (touched) =>
            touched.has(lastRoot) || touched.has(rootOf(ledger, threadId))
              ? Queue.offer(signal, undefined)
              : Effect.void,
          ),
        );
        const view = () => {
          lastRoot = rootOf(ledger, threadId);
          return familyView(ledger, lastRoot);
        };
        // The one-slot queue folds a burst into one view while the client is still reading.
        const next = Queue.take(signal).pipe(Effect.andThen(Effect.sync(view)));
        return Stream.concat(Stream.sync(view), Stream.fromEffectRepeat(next)).pipe(
          Stream.changesWith((left, right) => JSON.stringify(left) === JSON.stringify(right)),
        );
      }),
    );

  const byNewest = (a: TrackerAgentRow, b: TrackerAgentRow) =>
    b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);

  const subscribeRoots = (): Stream.Stream<TrackerRoots> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const signal = yield* Queue.sliding<void>(1);
        const subscription = yield* PubSub.subscribe(changes);
        // Roots touched since the last view; only those families are rebuilt.
        const stale = new Set<string>();
        yield* Effect.forkScoped(
          Stream.runForEach(Stream.fromSubscription(subscription), (touched) => {
            for (const root of touched) stale.add(root);
            return Queue.offer(signal, undefined);
          }),
        );
        const rows = new Map<string, TrackerAgentRow>();
        const view = (): TrackerRoots => ({ agents: [...rows.values()].toSorted(byNewest) });
        const first = () => {
          for (const [root, row] of rootViews(ledger)) rows.set(root, row);
          return view();
        };
        // Emits only when a rebuilt row differs; the one-slot queue folds a burst into one rebuild.
        const next = Queue.take(signal).pipe(
          Effect.andThen(
            Effect.sync(() => {
              const roots = new Set(stale);
              stale.clear();
              const fresh = rootViews(ledger, roots);
              let changed = false;
              for (const root of roots) {
                const row = fresh.get(root);
                const previous = rows.get(root);
                if (row === undefined) {
                  changed ||= rows.delete(root);
                } else if (previous === undefined || encodeRow(previous) !== encodeRow(row)) {
                  rows.set(root, row);
                  changed = true;
                }
              }
              return changed ? view() : null;
            }),
          ),
        );
        return Stream.concat(
          Stream.sync(first),
          Stream.fromEffectRepeat(next).pipe(
            Stream.filter((roots): roots is TrackerRoots => roots !== null),
          ),
        );
      }),
    );

  return TrackerService.of({ subscribeFamily, subscribeRoots });
});

export const layer = Layer.effect(TrackerService, make).pipe(Layer.provide(TrackerAgent.layer));
