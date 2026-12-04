import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isProviderDriverKind,
  PROVIDER_DISPLAY_NAMES,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { AgentElapsed } from "~/components/chat/AgentElapsed";
import { EngineIcon } from "~/components/control-room/EngineIcon";
import { StatusIcon } from "~/components/control-room/StatusIcon";
import { ScrollArea } from "~/components/ui/scroll-area";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { buildThreadRouteParams } from "~/threadRoutes";
import { subagentRows, type SubagentRow } from "./TasksPanel.logic";
import { ColumnHeader, ColumnStrip, useColumnCollapsed } from "./TrackerColumn";

const COLLAPSED_KEY = "t3code:subagents-column:collapsed";

/**
 * The open agent's direct children. A row opens that child's chat, one level down;
 * the chat's breadcrumb leads back up.
 */
export function SubagentsColumn(props: { readonly threadRef: ScopedThreadRef | null }) {
  const gt = useGT();
  if (props.threadRef === null) {
    return <ColumnStrip label={gt`Subagents`} hint={gt`No subagents at this level.`} />;
  }
  return <ThreadSubagentsColumn threadRef={props.threadRef} />;
}

function ThreadSubagentsColumn(props: { readonly threadRef: ScopedThreadRef }) {
  const { threadRef } = props;
  const gt = useGT();
  const [collapsed, setCollapsed] = useColumnCollapsed(COLLAPSED_KEY);
  const query = useEnvironmentQuery(
    orchestrationEnvironment.v2.trackerFamily({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  const navigate = useNavigate();

  const family = query.data;
  const rows = family === null ? [] : subagentRows(family, threadRef.threadId);
  if (rows.length === 0) {
    return <ColumnStrip label={gt`Subagents`} hint={gt`No subagents at this level.`} />;
  }
  if (collapsed) {
    return (
      <ColumnStrip
        label={gt`Subagents`}
        hint={gt`Expand subagents`}
        onExpand={() => setCollapsed(false)}
      />
    );
  }
  const openChild = (agentId: string) => {
    const target = scopeThreadRef(threadRef.environmentId, ThreadId.make(agentId));
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(target) });
  };
  return (
    <aside
      aria-label={gt`Subagents`}
      className="hidden w-68 shrink-0 flex-col border-border border-s font-mono lg:flex"
    >
      <ColumnHeader
        label={
          <>
            <span>{gt`Subagents`}</span>
            <span className="tabular-nums">{rows.length}</span>
          </>
        }
        collapseLabel={gt`Collapse subagents`}
        onCollapse={() => setCollapsed(true)}
      />
      <ScrollArea className="min-h-0 flex-1">
        <ul className="flex flex-col gap-1 px-2 pb-2">
          {rows.map((row) => (
            <SubagentItem key={row.agent.id} row={row} onOpen={() => openChild(row.agent.id)} />
          ))}
        </ul>
      </ScrollArea>
    </aside>
  );
}

function SubagentItem(props: { readonly row: SubagentRow; readonly onOpen: () => void }) {
  const { agent, task } = props.row;
  const gt = useGT();
  const work = task?.title ?? agent.summary;
  return (
    <li>
      <button
        type="button"
        onClick={props.onOpen}
        className="flex w-full flex-col gap-1.5 rounded-md border border-border bg-card p-2.5 text-left text-xs hover:bg-accent"
      >
        <span className="flex w-full items-center gap-2">
          <AgentEngineIcon engine={agent.engine} />
          <span className="min-w-0 flex-1 truncate font-semibold">
            {agent.title ?? gt`Untitled agent`}
          </span>
          {agent.runStartedAt === null ? null : (
            <span className="shrink-0 text-muted-foreground">
              <AgentElapsed
                agent={{ status: "running", startedAt: agent.runStartedAt, completedAt: null }}
                compact
              />
            </span>
          )}
          <StatusIcon status={agent.status} stuckReason={agent.stuckReason} />
        </span>
        {work === null ? null : (
          <span className="line-clamp-2 text-muted-foreground leading-snug">{work}</span>
        )}
      </button>
    </li>
  );
}

/** The provider the agent runs on; nothing when the tracker does not know it. */
function AgentEngineIcon(props: { readonly engine: string | null }) {
  const { engine } = props;
  if (engine === null || !isProviderDriverKind(engine)) return null;
  return <EngineIcon driverKind={engine} displayName={PROVIDER_DISPLAY_NAMES[engine] ?? engine} />;
}
