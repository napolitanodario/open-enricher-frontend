import {
  seconds,
  type Doc,
  type Run,
  type Details,
  type WindowData,
} from "./data";
export function sameSource(a: Run, b: Run): boolean {
  const x =
    a.result.source_fingerprint || a.attemptManifest?.source_fingerprint;
  const y =
    b.result.source_fingerprint || b.attemptManifest?.source_fingerprint;
  return a.video === b.video || !!(x && y && x === y);
}
export function sourceMismatch(a: Run, b: Run): boolean {
  const x =
    a.result.source_fingerprint || a.attemptManifest?.source_fingerprint;
  const y =
    b.result.source_fingerprint || b.attemptManifest?.source_fingerprint;
  return !!(x && y && x !== y);
}
export function sceneSettings(
  run: Run,
  details: Pick<Details, "vlm" | "dialogue">,
) {
  const v = details.vlm;
  const narrated =
    v.narrate_from_visual === true ||
    (Array.isArray(v.scene_timeline) &&
      v.scene_timeline.some(
        (s: Doc) => typeof s?.visual_description === "string",
      ));
  const config = run.historical ? {} : run.config;
  return {
    narrated,
    memory:
      v.vlm_memory_scenes !== undefined
        ? v.vlm_memory_scenes
        : config.vlm_memory_scenes,
    visualOnly: v.visual_only ?? config.visual_only,
    context: v.narration_context_scenes ?? config.narration_context_scenes,
    fullVisual:
      v.narrate_full_visual_without_exchanges ??
      config.narrate_full_visual_without_exchanges ??
      (run.historical ? undefined : false),
    selected:
      v.select_dialogue_exchanges ??
      details.dialogue.select_dialogue_exchanges ??
      config.select_dialogue_exchanges,
  };
}
export function selectedExchanges(window: WindowData): Doc[][] {
  const raw =
    window.visual.dialogue_exchanges ?? window.dialogue.dialogue_exchanges;
  return Array.isArray(raw)
    ? raw
        .filter(Array.isArray)
        .map((group: Doc[]) =>
          group.filter(
            (line) =>
              line &&
              typeof line.text === "string" &&
              Number.isFinite(seconds(line.start_timestamp)),
          ),
        )
    : [];
}
export function matchingLine(a: Doc, b: Doc): boolean {
  return (
    a.text === b.text &&
    seconds(a.start_timestamp) === seconds(b.start_timestamp)
  );
}
export function evidenceWindow(
  windows: WindowData[],
  evidence: Doc,
): WindowData | undefined {
  if (!Number.isInteger(evidence.scene_id) || evidence.scene_id < 1)
    return undefined;
  const window = windows.find(
    (w) =>
      w.sceneId === evidence.scene_id &&
      w.start === seconds(evidence.start_time) &&
      w.end === seconds(evidence.end_time),
  );
  if (!window || typeof evidence.quote !== "string" || !evidence.quote.trim())
    return undefined;
  const normalize = (text: string) => text.trim().replace(/\s+/g, " ");
  const fields = [
    "description",
    "visual_description",
    "dialogue_description",
    "subjects_and_objects",
    "actions",
    "on_screen_text",
    "camera_and_shot",
    "lighting_and_color",
  ];
  const quote = normalize(evidence.quote);
  return fields.some((field) =>
    [window.visual[field]]
      .flat()
      .some(
        (text) => typeof text === "string" && normalize(text).includes(quote),
      ),
  )
    ? window
    : undefined;
}
