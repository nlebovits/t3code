import type { LegendListRef } from "@legendapp/list/react";
import type { RunAttemptId, RunId } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
import type { TimelineEntry } from "../../session-logic";
import { useTimelineRevealStore } from "../../timelineRevealStore";
import type { MessagesTimelineHistoryControls } from "./MessagesTimeline";
import { timelineRowIndexForEntry, type MessagesTimelineRow } from "./MessagesTimeline.logic";

/**
 * Scrolls the timeline to an entry another surface asked for. Loads earlier history and opens the
 * fold that holds the entry first. A request that cannot land settles at the nearest row.
 */
export function useTimelineEntryReveal(input: {
  readonly threadKey: string;
  readonly entries: ReadonlyArray<TimelineEntry>;
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  readonly listReady: boolean;
  readonly historyControls: MessagesTimelineHistoryControls | undefined;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly viewOffset: number;
  readonly foldRunIdOf: (entryId: string) => RunId | undefined;
  readonly onExpandRun: (runId: RunId) => void;
  readonly onExpandAttempt: (attemptId: RunAttemptId) => void;
  readonly onNavigate: () => void;
}) {
  const { threadKey, rows, entries, listReady, historyControls } = input;
  const request = useTimelineRevealStore((store) =>
    store.request?.threadKey === threadKey ? store.request : null,
  );
  const rowIndex = request ? timelineRowIndexForEntry(rows, request.entryId) : -1;
  const progressRef = useRef<{ key: number | null; pages: Set<string>; expanded: boolean }>({
    key: null,
    pages: new Set(),
    expanded: false,
  });

  const scrollToRow = useEffectEvent((index: number, key: number) => {
    input.onNavigate();
    void input.listRef.current?.scrollToIndex({
      index,
      animated: false,
      viewOffset: input.viewOffset,
    });
    useTimelineRevealStore.getState().settle(key);
  });
  /** Opens the turn or attempt fold that hides the entry. False when no fold hides it. */
  const expandFold = useEffectEvent((entry: TimelineEntry) => {
    const runId = input.foldRunIdOf(entry.id);
    const attemptId = entry.attempt?.id;
    if (runId) input.onExpandRun(runId);
    if (attemptId) input.onExpandAttempt(attemptId);
    return runId !== undefined || attemptId !== undefined;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the list to an entry the reveal store requested once its row or history page arrives
  useEffect(() => {
    if (!request || !listReady) return;
    if (progressRef.current.key !== request.key) {
      progressRef.current = { key: request.key, pages: new Set(), expanded: false };
    }
    const progress = progressRef.current;
    const settle = () => useTimelineRevealStore.getState().settle(request.key);
    if (rowIndex >= 0) return scrollToRow(rowIndex, request.key);

    const entry = entries.find((candidate) => candidate.id === request.entryId);
    if (entry) {
      if (!progress.expanded) {
        progress.expanded = true;
        if (expandFold(entry)) return;
      }
      // A collapsed tool group hides the entry; its neighbourhood is the closest view.
      const after = rows.findIndex(
        (row) => typeof row.createdAt === "string" && row.createdAt >= entry.createdAt,
      );
      return scrollToRow(after >= 0 ? after : rows.length - 1, request.key);
    }

    const unloaded = historyControls?.hasMoreHistory || (historyControls?.gaps?.length ?? 0) > 0;
    if (!historyControls || !unloaded || historyControls.error) return settle();
    if (historyControls.loading) return;
    const cursor = entries[0]?.id ?? "first";
    if (progress.pages.has(cursor)) return settle();
    progress.pages.add(cursor);
    historyControls.onLoadEarlier(request.entryId);
  }, [request, listReady, rowIndex, entries, rows, historyControls]);
}
