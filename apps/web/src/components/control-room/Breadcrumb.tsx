import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId, type ScopedThreadRef, type TrackerFamily } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";

import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "~/components/WorkspaceBreadcrumb";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";

interface Crumb {
  readonly id: string;
  readonly title: string | null;
}

/** The agents from the family root down to `threadId`, or null when the family does not hold it. */
function familyChain(family: TrackerFamily, threadId: string): ReadonlyArray<Crumb> | null {
  const byId = new Map(family.agents.map((agent) => [agent.id, agent]));
  const chain: Crumb[] = [];
  const seen = new Set<string>();
  let agent = byId.get(threadId);
  if (agent === undefined) return null;
  while (agent !== undefined && !seen.has(agent.id)) {
    seen.add(agent.id);
    chain.unshift({ id: agent.id, title: agent.title });
    agent = agent.parentId === null ? undefined : byId.get(agent.parentId);
  }
  return chain;
}

/** The chat's only top bar: orchestrator › subagent › … down to the open thread. */
export function Breadcrumb(props: {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle: string;
}) {
  const { threadRef, threadTitle } = props;
  const gt = useGT();
  const query = useEnvironmentQuery(
    orchestrationEnvironment.v2.trackerFamily({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  const family = query.data;
  const chain = (family === null ? null : familyChain(family, threadRef.threadId)) ?? [
    { id: threadRef.threadId, title: threadTitle },
  ];
  const ancestors = chain.slice(0, -1);
  return (
    <WorkspaceBreadcrumb ariaLabel={gt`Agent breadcrumb`} className="flex-1 font-mono">
      {ancestors.map((crumb) => {
        const title = crumb.title ?? gt`Untitled agent`;
        return [
          <WorkspaceBreadcrumbItem key={crumb.id} className="min-w-0 shrink">
            <SharedTooltipTrigger
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams(
                    scopeThreadRef(threadRef.environmentId, ThreadId.make(crumb.id)),
                  )}
                  dir={textDirection(title)}
                  className="min-w-0 rounded-sm hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              }
              label={title}
            >
              <WorkspaceBreadcrumbText>{title}</WorkspaceBreadcrumbText>
            </SharedTooltipTrigger>
          </WorkspaceBreadcrumbItem>,
          <WorkspaceBreadcrumbSeparator key={`${crumb.id}:separator`}>
            <WorkspaceBreadcrumbText>›</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbSeparator>,
        ];
      })}
      <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
        <SharedTooltipTrigger
          render={<h2 className="min-w-0" dir={textDirection(threadTitle)} />}
          label={threadTitle}
        >
          <WorkspaceBreadcrumbText>{threadTitle}</WorkspaceBreadcrumbText>
        </SharedTooltipTrigger>
      </WorkspaceBreadcrumbItem>
    </WorkspaceBreadcrumb>
  );
}
