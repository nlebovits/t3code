import * as Schema from "effect/Schema";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";

/** Whether a column beside the chat is folded to its strip, remembered on this device. */
export function useColumnCollapsed(storageKey: string) {
  return useLocalStorage(storageKey, false, Schema.Boolean);
}

/** A column's header: its label, then the control that folds it to a strip. */
export function ColumnHeader(props: {
  readonly label: ReactNode;
  readonly collapseLabel: string;
  readonly onCollapse: () => void;
}) {
  return (
    <div className="flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 ps-4 pe-2">
      <h2 className="flex min-w-0 flex-1 items-baseline gap-2 font-semibold text-muted-foreground text-xs uppercase tracking-wider">
        {props.label}
      </h2>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label={props.collapseLabel}
        onClick={props.onCollapse}
      >
        <ChevronRightIcon />
      </Button>
    </div>
  );
}

/**
 * A folded column: a thin strip with its label running down it. Without `onExpand`
 * the strip only names the column, for a column with nothing to show.
 */
export function ColumnStrip(props: {
  readonly label: string;
  readonly hint: string;
  readonly onExpand?: () => void;
}) {
  const className =
    "hidden w-9 shrink-0 items-start justify-center border-border border-s py-3 font-mono font-semibold text-muted-foreground text-xs uppercase tracking-wider [writing-mode:vertical-rl] lg:flex";
  return props.onExpand === undefined ? (
    <aside aria-label={props.hint} className={cn(className, "opacity-60")}>
      {props.label}
    </aside>
  ) : (
    <button
      type="button"
      aria-label={props.hint}
      onClick={props.onExpand}
      className={cn(className, "hover:bg-accent hover:text-foreground")}
    >
      {props.label}
    </button>
  );
}
