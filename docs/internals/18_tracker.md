# Task tracker

The tracker keeps one ledger of tasks and agents per thread family and serves it to the Tasks panel. Its core is the pure fold in [`packages/tracker`](../../packages/tracker/src/ledger.ts). The server feeds it from the orchestration event log in [`TrackerService`](../../apps/server/src/tracker/TrackerService.ts), and [`trackerEvents.ts`](../../apps/server/src/tracker/trackerEvents.ts) is the only file that knows orchestration event shapes.

## Its own file, not a projection

The ledger lives in `stateDir/tracker/ledger.json` with the event-log sequence it has read through. It is not a table in `statev2.sqlite`, so the fork adds no migration numbers that would collide with upstream. A missing, stale-version, or unreadable file is rebuilt from the retained event log. If the log was pruned past the saved cursor, the tracker resumes from what remains.

The fold takes plain-string facts (`TrackerEvent`), not orchestration events. Sessions T3 Code did not start can feed the same ledger through another adapter.

## Nesting follows subagent nodes

Claude gives a nested subagent's child thread the root as `parentThreadId`. The real parent is the subagent whose node is the nested one's `parentNodeId`. The ledger maps each subagent node to its child agent and nests by that map. `agent.seen` never reparents an agent that a subagent record already placed.

## Who owns a request

Codex shows a descendant's approval in the root chat, and the run that asks belongs to the root. The request node's `parentNodeId` names the top-level subagent node on the path to the asking child. The tracker records that as an alias from the request node and charges the request to the agent behind the subagent node. The anchor stays in the chat that shows the request, which can differ from the stuck agent.

## Anchors

An anchor is `messageId ?? turnItemId` in a named chat, the same entry id that thread find and the timeline rows use. A task records one on creation and one on every status change. The web jumps to one through `timelineRevealStore`. The timeline loads earlier history and opens the fold that hides the entry before it scrolls.

## The tracker agent

Agents commit to work in prose ("I'll open a PR") that no plan records. After an agent's run ends and stays quiet for a few seconds, [`TrackerService`](../../apps/server/src/tracker/TrackerService.ts) hands that run's chat and the agent's tasks to a cheap model through the free-form text-generation operation, at most one read per agent at a time. It never runs during a run, never blocks one, and drops its read on any error. Run ends replayed during a rebuild are old history and trigger nothing. The model may only write a one-line summary, add or finish `tracker` tasks anchored at entries it was shown, and give a long plan step a short display title; it never changes a status a fact owns. Its facts live only in `ledger.json`, so a rebuild loses them until the next run ends.

## Stopped short

When a run ends while the agent still has open plan or `tracker` tasks, those tasks show stuck with the detail `stopped_with_open_task`, and so does the agent. This needs no model: the agent stopped, and its own list says it was not done. The next run of that agent returns each task to the status its source last gave it.
