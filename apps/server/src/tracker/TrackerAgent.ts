import {
  DEFAULT_TEXT_GENERATION_MODEL,
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
  DEFAULT_TEXT_GENERATION_REASONING_EFFORT,
  isProviderDriverKind,
  type ModelSelection,
  type ServerSettings,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerSettingsService from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  buildTrackerAgentPrompt,
  decodeTrackerAgentReply,
  type TrackerAgentInput,
  type TrackerAgentReply,
} from "./trackerAgentPrompt.ts";

class TrackerAgentError extends Schema.TaggedError<TrackerAgentError>()("TrackerAgentError", {
  stage: Schema.Literals(["settings", "workspace", "model", "reply"]),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `The tracker agent failed at the ${this.stage} stage.`;
  }
}

/** The model behind the background tracker agent. Tests replace it with a fake. */
export class TrackerAgent extends Context.Service<
  TrackerAgent,
  {
    /** Reads one finished run and says what the tracker should record about it. */
    readonly generate: (
      input: TrackerAgentInput,
    ) => Effect.Effect<TrackerAgentReply, TrackerAgentError>;
  }
>()("t3/tracker/TrackerAgent") {}

/**
 * The cheapest text-generation model of the thread's own provider. The configured title model
 * wins when it already runs on that provider, and also serves providers with no cheap default.
 */
function trackerModelSelection(
  settings: Pick<ServerSettings, "providerInstances" | "textGenerationModelSelection">,
  thread: ModelSelection,
): ModelSelection {
  const configured = settings.textGenerationModelSelection;
  if (configured.instanceId === thread.instanceId) return configured;
  const instance = Object.hasOwn(settings.providerInstances, thread.instanceId)
    ? settings.providerInstances[thread.instanceId]
    : undefined;
  const driver =
    instance?.driver ?? (isProviderDriverKind(thread.instanceId) ? thread.instanceId : undefined);
  const model =
    driver === undefined ? undefined : DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[driver];
  if (model === undefined) return configured;
  return model === DEFAULT_TEXT_GENERATION_MODEL
    ? {
        instanceId: thread.instanceId,
        model,
        options: [{ id: "reasoningEffort", value: DEFAULT_TEXT_GENERATION_REASONING_EFFORT }],
      }
    : { instanceId: thread.instanceId, model };
}

const make = Effect.gen(function* () {
  const textGeneration = yield* TextGeneration.TextGeneration;
  const serverSettings = yield* ServerSettingsService.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;

  const generate: TrackerAgent["Service"]["generate"] = Effect.fn("TrackerAgent.generate")(
    function* (input) {
      const settings = resolveProjectSettings(
        yield* serverSettings.getSettings.pipe(
          Effect.mapError((cause) => new TrackerAgentError({ stage: "settings", cause })),
        ),
        input.projectId,
      ).settings;
      // Providers run in a working directory; the tracker reads the chat, never a checkout.
      const cwd = yield* fileSystem
        .makeTempDirectoryScoped({ prefix: "t3-tracker-agent-" })
        .pipe(Effect.mapError((cause) => new TrackerAgentError({ stage: "workspace", cause })));
      // The free-form prompt operation; its reply carries the report as a JSON string.
      const generated = yield* textGeneration
        .generateTranscriptionPostProcessing({
          cwd,
          prompt: buildTrackerAgentPrompt(input),
          modelSelection: trackerModelSelection(settings, input.threadModelSelection),
        })
        .pipe(Effect.mapError((cause) => new TrackerAgentError({ stage: "model", cause })));
      return yield* decodeTrackerAgentReply(generated.transcription).pipe(
        Effect.mapError((cause) => new TrackerAgentError({ stage: "reply", cause })),
      );
    },
    Effect.scoped,
  );

  return TrackerAgent.of({ generate });
});

export const layer = Layer.effect(TrackerAgent, make);
