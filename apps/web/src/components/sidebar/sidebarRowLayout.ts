import {
  isDefaultSidebarRowLayout as isDefaultLayoutFor,
  resolveSidebarRowLayout as resolveLayoutFor,
  storedSidebarRowLayout as storedLayoutFor,
  type SidebarRowLayout,
  type SidebarRowToken,
  type StoredSidebarRowLayout,
} from "@t3tools/client-runtime/thread-row-layout";

export * from "@t3tools/client-runtime/thread-row-layout";

// The web sidebar's default card: only the name on top, then where the session runs, its engine,
// status and last-used date, and its open work. Project, branch, terminals and links wait in the
// hover card.
// These local exports shadow the shared ones, so the sidebar and the layout editor agree.
const WEB_DEFAULT_STORED_LAYOUT = {
  top: ["title"],
  middle: [],
  bottom: ["environment:compact", "agents", "time", "spacer", "subagents"],
  hidden: ["projectIcon", "projectName", "branch:wide", "terminals", "pullRequest", "issues"],
} as const;

export function resolveSidebarRowLayout(stored: StoredSidebarRowLayout): SidebarRowLayout {
  return resolveLayoutFor(stored, WEB_DEFAULT_STORED_LAYOUT);
}

export const DEFAULT_SIDEBAR_ROW_LAYOUT = resolveSidebarRowLayout({});

export function isDefaultSidebarRowLayout(layout: SidebarRowLayout): boolean {
  return isDefaultLayoutFor(layout, WEB_DEFAULT_STORED_LAYOUT);
}

export function storedSidebarRowLayout(layout: SidebarRowLayout): StoredSidebarRowLayout {
  return storedLayoutFor(layout, WEB_DEFAULT_STORED_LAYOUT);
}

const SHARED_TEXT_CLASS_NAME = "min-w-0 max-w-max basis-0 grow-[100]";

/**
 * Text items split a crowded line evenly and give back what they don't need, so a short branch
 * keeps its full width beside a long project name. Spacers get only what the text leaves over.
 */
export function sidebarRowItemFlexClassName(token: SidebarRowToken, titleStretches: boolean) {
  switch (token.id) {
    case "spacer":
      return "min-w-0 flex-1";
    case "title":
      // A crowded line still leaves the title a few characters.
      return titleStretches
        ? "min-w-12 basis-0 grow-[100]"
        : "min-w-12 max-w-max basis-0 grow-[100]";
    case "projectName":
      return SHARED_TEXT_CLASS_NAME;
    case "branch":
    case "environment":
      return token.form === "compact" ? "shrink-0" : SHARED_TEXT_CLASS_NAME;
    default:
      return "shrink-0";
  }
}
