import { ProviderDriverKind } from "@t3tools/contracts";

import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { ClaudeAI, OpenAI, type Icon } from "~/components/Icons";
import { cn } from "~/lib/utils";

// One-color logos, as Zed draws its agents, so the engine reads as an icon among icons.
const MONO_LOGO: Partial<Record<ProviderDriverKind, Icon>> = {
  [ProviderDriverKind.make("claudeAgent")]: ClaudeAI,
  [ProviderDriverKind.make("codex")]: OpenAI,
};

/** The engine an agent runs on. Other providers keep their own icon, in gray. */
export function EngineIcon(props: {
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly className?: string;
}) {
  const Logo = MONO_LOGO[props.driverKind];
  if (Logo === undefined) {
    return (
      <ProviderInstanceIcon
        driverKind={props.driverKind}
        displayName={props.displayName}
        size="compact"
        iconClassName="grayscale opacity-70"
      />
    );
  }
  return (
    <Logo
      role="img"
      aria-label={props.displayName}
      className={cn("size-3.5 shrink-0 fill-current text-muted-foreground", props.className)}
    />
  );
}
