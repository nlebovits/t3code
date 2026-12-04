import { useGT } from "gt-react";
import { MonitorIcon, ServerIcon } from "lucide-react";

import { cn } from "~/lib/utils";

/**
 * Where an agent runs, as one icon: this machine or another one.
 * The host's name belongs in a hover, not on the row.
 */
export function LocationIcon(props: {
  readonly remote: boolean;
  readonly hostName?: string | null;
  readonly className?: string;
}) {
  const gt = useGT();
  const kind = props.remote ? gt`Remote machine` : gt`This machine`;
  const label = props.hostName ? `${kind}: ${props.hostName}` : kind;
  const Icon = props.remote ? ServerIcon : MonitorIcon;
  return (
    <Icon
      role="img"
      aria-label={label}
      strokeWidth={1.75}
      className={cn("size-3.5 shrink-0 text-muted-foreground", props.className)}
    />
  );
}
