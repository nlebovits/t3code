import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  ThreadId,
  type ScopedThreadRef,
  type TrackerAnchor,
  type TrackerTask,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { useState } from "react";

import {
  StatusIcon,
  TRACKER_STATUS_LABELS,
  TRACKER_STUCK_REASON_LABELS,
} from "~/components/control-room/StatusIcon";
import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { cn } from "~/lib/utils";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useTimelineRevealStore } from "~/timelineRevealStore";
import { agentTasks, latestAnchor, STOPPED_WITH_OPEN_TASK } from "./TasksPanel.logic";
import { ColumnHeader, ColumnStrip, useColumnCollapsed } from "./TrackerColumn";

/** Details the server reports in place of free text, keyed by that detail. */
const DETAIL_LABELS: Record<string, string | Msg> = {
  approval: msg("Needs approval"),
  user_input: msg("Has a question"),
  [STOPPED_WITH_OPEN_TASK]: msg("The agent stopped before finishing this."),
};

const COLLAPSED_KEY = "t3code:tasks-column:collapsed";

/** The open agent's to-do list beside the chat, on every thread. A draft has no tasks yet. */
export function TasksColumn(props: { readonly threadRef: ScopedThreadRef | null }) {
  const gt = useGT();
  const [collapsed, setCollapsed] = useColumnCollapsed(COLLAPSED_KEY);
  if (collapsed) {
    return (
      <ColumnStrip label={gt`Tasks`} hint={gt`Expand tasks`} onExpand={() => setCollapsed(false)} />
    );
  }
  return (
    <aside
      aria-label={gt`Tasks`}
      className="hidden w-72 shrink-0 flex-col border-border border-s font-mono lg:flex"
    >
      <ColumnHeader
        label={gt`Tasks`}
        collapseLabel={gt`Collapse tasks`}
        onCollapse={() => setCollapsed(true)}
      />
      {props.threadRef === null ? (
        <p className="px-4 py-2 text-muted-foreground text-xs">{gt`No tasks yet.`}</p>
      ) : (
        <TasksPanel key={scopedThreadKey(props.threadRef)} threadRef={props.threadRef} />
      )}
    </aside>
  );
}

function TasksPanel(props: { readonly threadRef: ScopedThreadRef }) {
  const { threadRef } = props;
  const gt = useGT();
  const query = useEnvironmentQuery(
    orchestrationEnvironment.v2.trackerFamily({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  const navigate = useNavigate();
  const [openId, setOpenId] = useState<string | null>(null);

  const showInChat = (anchor: TrackerAnchor) => {
    const target = scopeThreadRef(threadRef.environmentId, ThreadId.make(anchor.agentId));
    useTimelineRevealStore.getState().reveal(scopedThreadKey(target), anchor.entryId);
    if (anchor.agentId !== threadRef.threadId) {
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(target) });
    }
  };
  const toggle = (task: TrackerTask) => {
    if (openId === task.id) {
      setOpenId(null);
      return;
    }
    setOpenId(task.id);
    const anchor = latestAnchor(task);
    if (anchor !== null) showInChat(anchor);
  };

  const family = query.data;
  if (family === null) {
    return (
      <p className="px-4 py-2 text-muted-foreground text-xs">
        {query.error === null ? gt`Loading tasks…` : gt`Could not load tasks.`}
      </p>
    );
  }
  const tasks = agentTasks(family, threadRef.threadId);
  if (tasks.length === 0) {
    return <p className="px-4 py-2 text-muted-foreground text-xs">{gt`No tasks yet.`}</p>;
  }
  return (
    <ScrollArea className="min-h-0 flex-1">
      <ul className="flex flex-col gap-1.5 px-2.5 pb-2.5">
        {tasks.map((task) => (
          <TaskItem
            key={task.id}
            task={task}
            open={openId === task.id}
            onToggle={() => toggle(task)}
            onShowInChat={showInChat}
          />
        ))}
      </ul>
    </ScrollArea>
  );
}

function TaskItem(props: {
  readonly task: TrackerTask;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onShowInChat: (anchor: TrackerAnchor) => void;
}) {
  const { task, open, onToggle, onShowInChat } = props;
  const messages = useMessages();
  return (
    <li
      className={cn(
        "flex flex-col rounded-md border bg-card text-xs",
        open ? "border-ring/50" : "border-border",
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-start gap-2.5 rounded-md p-2.5 text-left hover:bg-accent"
      >
        <span className="min-w-0 flex-1 leading-snug">{task.title}</span>
        <StatusIcon status={task.status} stuckReason={task.stuckReason} />
      </button>
      {open ? (
        <div className="flex flex-col gap-1.5 px-2.5 pb-2.5 text-muted-foreground">
          <TaskDetail task={task} />
          {task.link === null ? null : (
            <a
              href={task.link}
              target="_blank"
              rel="noopener noreferrer"
              className="truncate text-info underline-offset-4 hover:underline"
            >
              {task.link}
            </a>
          )}
          {task.anchors.length === 0 ? null : (
            <ol className="flex flex-col">
              {task.anchors.toReversed().map((anchor) => (
                <li key={`${anchor.entryId}:${anchor.status}:${anchor.at}`}>
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    className="w-full justify-start"
                    onClick={() => onShowInChat(anchor)}
                  >
                    <span aria-hidden>↳</span>
                    <span>{messages(TRACKER_STATUS_LABELS[anchor.status])}</span>
                    <RelativeTime timestamp={anchor.at} />
                  </Button>
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : null}
    </li>
  );
}

/** Why the task is stuck, then the server's detail, labelled when it is a known kind. */
function TaskDetail(props: { readonly task: TrackerTask }) {
  const { task } = props;
  const messages = useMessages();
  const reason =
    task.status === "stuck" && task.stuckReason !== null
      ? messages(TRACKER_STUCK_REASON_LABELS[task.stuckReason])
      : null;
  const known =
    task.detail !== null && Object.hasOwn(DETAIL_LABELS, task.detail)
      ? DETAIL_LABELS[task.detail]
      : undefined;
  const detail = known === undefined ? task.detail : messages(known);
  return (
    <>
      {reason === null ? null : <p className="text-warning leading-snug">{reason}</p>}
      {detail === null ? null : <p className="leading-snug">{detail}</p>}
    </>
  );
}
