import { create } from "zustand";

/** A request from outside a chat, such as the tasks panel, to bring one of its entries into view. */
export interface TimelineRevealRequest {
  readonly threadKey: string;
  readonly entryId: string;
  /** Distinguishes a repeated request for the same entry. */
  readonly key: number;
}

interface TimelineRevealStore {
  request: TimelineRevealRequest | null;
  reveal: (threadKey: string, entryId: string) => void;
  settle: (key: number) => void;
}

let nextRevealKey = 0;

export const useTimelineRevealStore = create<TimelineRevealStore>((set) => ({
  request: null,
  reveal: (threadKey, entryId) => {
    nextRevealKey += 1;
    set({ request: { threadKey, entryId, key: nextRevealKey } });
  },
  settle: (key) => set((state) => (state.request?.key === key ? { request: null } : state)),
}));
