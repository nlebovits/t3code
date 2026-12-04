import {
  ProviderDriverKind,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";

import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { EngineIcon } from "./EngineIcon";

const SHOWN_DRIVERS = [ProviderDriverKind.make("claudeAgent"), ProviderDriverKind.make("codex")];
const LOW_PERCENT = 10;

/** The limit that runs out first, among those that apply to every model. */
function tightestWindow(
  windows: ReadonlyArray<ServerProviderUsageWindow>,
): ServerProviderUsageWindow | null {
  let tightest: ServerProviderUsageWindow | null = null;
  for (const window of windows) {
    if (window.modelIds !== undefined || window.providerIds !== undefined) continue;
    if (tightest === null || window.usedPercent > tightest.usedPercent) tightest = window;
  }
  return tightest;
}

/** Time until the reset as one short span: 3d 4h, 5h, or 40m. */
function resetSpan(resetsAt: string | undefined, nowMs: number): string | null {
  if (resetsAt === undefined) return null;
  const minutes = Math.max(0, Math.round((Date.parse(resetsAt) - nowMs) / 60_000));
  if (Number.isNaN(minutes)) return null;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h`;
  return `${minutes}m`;
}

/** Per engine: its logo, the percent left, and the time until that limit resets. */
export function UsageLine(props: { readonly providers: ReadonlyArray<ServerProvider> }) {
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const entries = SHOWN_DRIVERS.flatMap((driver) => {
    for (const provider of props.providers) {
      if (provider.driver !== driver || !provider.enabled) continue;
      const window = tightestWindow(provider.usageLimits?.windows ?? []);
      if (window !== null) return [{ provider, window }];
    }
    return [];
  });
  if (entries.length === 0) return null;
  return (
    <span className="flex items-center gap-4 tabular-nums">
      {entries.map(({ provider, window }) => {
        const left = Math.max(0, Math.round(100 - window.usedPercent));
        const reset = resetSpan(window.resetsAt, nowMs);
        return (
          <span
            key={provider.instanceId}
            className={cn(
              "flex items-center gap-1.5 whitespace-nowrap",
              left < LOW_PERCENT && "text-destructive",
            )}
          >
            <EngineIcon
              driverKind={provider.driver}
              displayName={provider.displayName ?? provider.driver}
              {...(left < LOW_PERCENT ? { className: "text-destructive" } : {})}
            />
            <span>{left}%</span>
            {reset === null ? null : <span>{reset}</span>}
          </span>
        );
      })}
    </span>
  );
}
