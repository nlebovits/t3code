import type { OrchestrationV2DomainEvent } from "@t3tools/contracts";
import type { TrackerEvent } from "@t3tools/tracker";
import * as DateTime from "effect/DateTime";

const nodeKey = (id: string) => `node:${id}`;

/** Maps one persisted orchestration event to the tracker facts it carries. */
export function trackerEventsFromDomainEvent(
  event: OrchestrationV2DomainEvent,
): ReadonlyArray<TrackerEvent> {
  const at = DateTime.formatIso(event.occurredAt);
  switch (event.type) {
    case "thread.created":
    case "thread.metadata-updated": {
      const lineage = event.payload.lineage;
      return [
        {
          type: "agent.seen",
          agentId: event.payload.id,
          // Forks, side chats, and workflow steps are their own conversations.
          parentId: lineage.relationshipToParent === "subagent" ? lineage.parentThreadId : null,
          title: event.payload.title,
          at,
        },
      ];
    }
    case "thread.deleted":
      return [{ type: "agent.removed", agentId: event.payload.id, at }];
    case "run.created":
    case "run.updated":
      return [
        {
          type: "run.updated",
          agentId: event.payload.threadId,
          runId: event.payload.id,
          status: event.payload.status,
          entryId: event.payload.userMessageId,
          at,
        },
      ];
    case "provider-thread.updated":
      return event.payload.appThreadId === null
        ? []
        : [
            {
              type: "agent.engine",
              agentId: event.payload.appThreadId,
              engine: event.payload.driver,
              at,
            },
          ];
    case "node.updated": {
      const node = event.payload;
      // A request node hangs off the subagent node that leads to whoever asked.
      return (node.kind === "approval_request" || node.kind === "user_input_request") &&
        node.parentNodeId !== null
        ? [{ type: "alias", key: nodeKey(node.id), target: node.parentNodeId, at }]
        : [];
    }
    case "subagent.updated": {
      const subagent = event.payload;
      return [
        {
          type: "subagent.updated",
          subagentId: subagent.id,
          parentAgentId: subagent.threadId,
          parentNodeId: subagent.parentNodeId,
          childAgentId: subagent.childThreadId,
          title: subagent.title,
          prompt: subagent.prompt,
          status: subagent.status,
          progress: subagent.progress ?? null,
          result: subagent.result,
          engine: subagent.driver,
          at,
        },
      ];
    }
    case "runtime-request.updated":
      return [
        {
          type: "request.updated",
          agentId: event.threadId,
          // Codex shows a descendant's approval in the root chat, under that subagent's node.
          ownerKey: nodeKey(event.payload.nodeId),
          requestId: event.payload.id,
          kind: event.payload.kind,
          open: event.payload.status === "pending",
          at,
        },
      ];
    case "turn-item.updated": {
      const item = event.payload;
      switch (item.type) {
        case "todo_list":
          return [
            {
              type: "plan.updated",
              agentId: item.threadId,
              entryId: item.id,
              steps: item.steps.map((step) => ({
                id: step.id,
                text: step.text,
                status: step.status,
              })),
              at,
            },
          ];
        case "subagent":
          return [
            {
              type: "subagent.anchored",
              subagentId: item.subagentId,
              parentAgentId: item.threadId,
              entryId: item.id,
              at,
            },
          ];
        case "approval_request":
        case "user_input_request":
          return [
            {
              type: "request.anchored",
              agentId: item.threadId,
              requestId: item.requestId,
              entryId: item.id,
              at,
            },
          ];
        case "error":
          return [
            {
              type: "error.reported",
              agentId: item.threadId,
              entryId: item.id,
              message: item.failure.message,
              at,
            },
          ];
        default:
          return [];
      }
    }
    default:
      return [];
  }
}
