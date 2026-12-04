import type { TrackerStatus, TrackerStuckReason } from "@t3tools/contracts";
import { msg, useMessages, type Msg } from "gt-react";

import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotDashedIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";

import { cn } from "~/lib/utils";

export const TRACKER_STATUS_LABELS: Record<TrackerStatus, string | Msg> = {
  not_started: msg("Not started"),
  running: msg("Running"),
  stuck: msg("Stuck"),
  done: msg("Done"),
};

export const TRACKER_STUCK_REASON_LABELS: Record<TrackerStuckReason, string | Msg> = {
  waiting_on_user: msg("Waiting on you"),
  blocked: msg("Blocked"),
  failed: msg("Failed"),
};

/** Lower ranks sort first: stuck work leads every list. */
export const TRACKER_STATUS_RANK: Record<TrackerStatus, number> = {
  stuck: 0,
  running: 1,
  not_started: 2,
  done: 3,
};

// Zed's to-do glyphs, drawn from Lucide: dashed ring, dashed ring with a dot, triangle, check.
const STATUS_ICON: Record<TrackerStatus, LucideIcon> = {
  not_started: CircleDashedIcon,
  running: CircleDotDashedIcon,
  stuck: TriangleAlertIcon,
  done: CircleCheckIcon,
};

// Color means news: something is stuck or finished. Work in progress stays neutral.
const STATUS_TONE: Record<TrackerStatus, string> = {
  not_started: "text-muted-foreground",
  running: "text-foreground",
  stuck: "text-warning",
  done: "text-success",
};

/** The tracker's four states as static icons. Never animated: they sit on screen for hours. */
export function StatusIcon(props: {
  readonly status: TrackerStatus;
  readonly stuckReason?: TrackerStuckReason | null;
  readonly className?: string;
}) {
  const messages = useMessages();
  const label =
    props.status === "stuck" && props.stuckReason
      ? messages(TRACKER_STUCK_REASON_LABELS[props.stuckReason])
      : messages(TRACKER_STATUS_LABELS[props.status]);
  const Icon = STATUS_ICON[props.status];
  return (
    <Icon
      role="img"
      aria-label={label}
      strokeWidth={1.75}
      className={cn("size-4 shrink-0", STATUS_TONE[props.status], props.className)}
    >
      <title>{label}</title>
    </Icon>
  );
}
