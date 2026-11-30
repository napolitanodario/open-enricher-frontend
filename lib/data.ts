import { auditArtifacts } from "./archive";
import { checkEvaluation, type Evaluation } from "./evaluation";
export { evaluationState } from "./evaluation";
import {
  HardwareData,
  measurement,
  parsePerformanceCsv,
  parseResourceCsv,
  timestampRange,
} from "./performance";

export type Doc = Record<string, any>;
export type SourceFile = { path: string; file: File };
export type Run = {
  id: string;
  importId: string;
  folder: string;
  label: string;
  video: string;
  config: Doc;
  manifest: Doc;
  result: Doc;
  score: Doc | null;
  files: SourceFile[];
  allFiles: SourceFile[];
  warnings: string[];
  experimentFolder?: string;
  historical?: boolean;
  identitySource?: "archive" | "attempt" | "legacy" | "local";
  attemptManifest?: Doc;
  blockedFiles?: string[];
  evaluations?: { metadata: Evaluation; understanding: Evaluation };
};
export type WindowData = {
  start: number;
  end: number;
  dialogue: Doc;
  visual: Doc;
  frames: Doc[];
  windowNumber?: number;
  frameError?: string;
  sceneId?: number;
  visualRecovery?: Doc;
  sampling?: Doc;
};
export type Details = {
  audio: Doc[];
  dialogue: Doc;
  vlm: Doc;
  profile: Doc;
  timings: Doc;
  hardware: HardwareData;
  windows: WindowData[];
  synopsis: string;
  audioLanguage?: string;
  metadataLanguage?: string;
  sources: SourceFile[];
  warnings: string[];
};
export function seconds(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return NaN;
  if (!value.includes(":")) return Number(value);
  return value.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
}
export function clock(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const s = Math.max(0, Math.floor(value));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
export function duration(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return value >= 60
    ? `${(value / 60).toFixed(1)} min`
    : `${value.toFixed(2)} s`;
}
export function transcriptFor(audio: Doc[], start: number, end: number): Doc[] {
  return audio.filter(
    (line) =>
      seconds(line.start_timestamp) < end &&
      seconds(line.end_timestamp) > start,
  );
}
export function isCached(run: Run, stage: string) {
  return run.result.stages?.some(
    (s: Doc) =>
      s.stage === stage && ["skipped_cache", "cached"].includes(s.status),
  );
}
function normalize(path: string) {
  return path.replaceAll("\\", "/").replace(/^\.\//, "");
}
async function json(
  source: SourceFile | undefined,
  warnings: string[],
): Promise<Doc | Doc[] | null> {
  if (!source) return null;
  try {
    const value = JSON.parse(await source.file.text());
    if (!value || typeof value !== "object")
      throw new Error("Expected JSON object or array");
    return value;
  } catch (e) {
    warnings.push(
      `${source.path}: ${e instanceof Error ? e.message : "Invalid JSON"}`,
    );
    return null;
  }
}
function object(value: Doc | Doc[] | null): Doc {
  return value && !Array.isArray(value) ? value : {};
}
export async function importFiles(
  input: File[],
  importId: string,
): Promise<Run[]> {
  const hasHierarchy = input.some((file) =>
    file.webkitRelativePath?.includes("/"),
  );
  if (!hasHierarchy && new Set(input.map((f) => f.name)).size !== input.length)
    throw new Error(
      "Duplicate filenames in individual-file selection. Use folder import to retain run boundaries.",
    );
  const allFiles = input.map((file) => ({
    file,
    path: normalize(
      file.webkitRelativePath ||
        (hasHierarchy
          ? file.name
          : `local-import/single-run/video/${file.name}`),
    ),
  }));
  // Per-video directories, rather than the configuration name, identify archive boundaries.
  const folders = new Set(
    allFiles
      .filter(
        (s) =>
          /(?:_audio|_dialogue|_vlm|_llm)\.json$/.test(s.path) ||
          /\/result\.json$/.test(s.path),
      )
      .map((s) => s.path.slice(0, s.path.lastIndexOf("/"))),
  );
  const runs: Run[] = [];
  for (const folder of folders) {
    if (!folder || folder.includes("/_cache/")) continue;
    const warnings: string[] = [];
    if (!hasHierarchy)
      warnings.push(
        "Individual-file import: hierarchy is unavailable. Import one video from one run at a time.",
      );
    const files = allFiles.filter(
      (s) => s.path.slice(0, s.path.lastIndexOf("/")) === folder,
    );
    const historical = folder.includes("/_previous/");
    const parent = historical
      ? folder.split("/_previous/")[0]
      : folder.slice(0, folder.lastIndexOf("/"));
    const find = (path: string) => allFiles.find((s) => s.path === path);
    const manifest = historical
      ? {}
      : object(await json(find(`${parent}/run.json`), warnings));
    const config = object(await json(find(`${parent}/variant.json`), warnings));
    for (const key of [
      "run_id",
      "experiment_id",
      "started_at",
      "source_commit",
    ]) {
      if (manifest[key] !== undefined && typeof manifest[key] !== "string") {
        warnings.push(`run.json: ${key} must be a string.`);
        delete manifest[key];
      }
    }
    for (const key of ["experiment_id", "title"]) {
      if (config[key] !== undefined && typeof config[key] !== "string") {
        warnings.push(`variant.json: ${key} must be a string.`);
        delete config[key];
      }
    }
    if (
      config.interval_seconds !== undefined &&
      (!Number.isFinite(config.interval_seconds) ||
        config.interval_seconds <= 0)
    ) {
      warnings.push("variant.json: invalid interval_seconds.");
      delete config.interval_seconds;
    }
    if (
      config.vlm_memory_scenes !== undefined &&
      config.vlm_memory_scenes !== null &&
      !Number.isFinite(config.vlm_memory_scenes)
    ) {
      warnings.push("variant.json: invalid vlm_memory_scenes.");
      delete config.vlm_memory_scenes;
    }
    const result = object(
      await json(
        files.find((s) => s.path.endsWith("/result.json")),
        warnings,
      ),
    );
    result.stages = Array.isArray(result.stages)
      ? result.stages.filter((s: Doc) => s && typeof s.stage === "string")
      : [];
    if (typeof result.video !== "string") delete result.video;
    if (typeof result.status !== "string") delete result.status;
    const artifact = files.find((s) =>
      /_(audio|dialogue|vlm|llm)\.json$/.test(s.path),
    );
    const video =
      result.video ||
      artifact?.path
        .split("/")
        .pop()
        ?.replace(/_(audio|dialogue|vlm|llm)\.json$/, "") ||
      folder.split("/").pop() ||
      "Unknown video";
    const attemptManifest = object(
      await json(
        files.find((s) => s.path.endsWith("_manifest.json")),
        warnings,
      ),
    );
    const blockedFiles = await auditArtifacts(
      files,
      result,
      attemptManifest,
      warnings,
    );
    const scoreValue = await json(
      files.find((s) => s.path.endsWith("/score.json")),
      warnings,
    );
    const score = scoreValue && !Array.isArray(scoreValue) ? scoreValue : null;
    const understanding = object(
      await json(
        files.find((s) => s.path.endsWith("/video_understanding_score.json")),
        warnings,
      ),
    );
    const synopsisCandidates = allFiles.filter((s) =>
      s.path.endsWith(`/synopsis/${video}_summary.txt`),
    );
    const loopSource =
      find(`${parent.split("/").slice(0, -1).join("/")}/loop_summary.json`) ||
      find(`${parent}/loop_summary.json`);
    const loopDocument = historical ? null : await json(loopSource, warnings);
    const loop = Array.isArray(loopDocument)
      ? loopDocument.find(
          (row: Doc) =>
            row?.experiment_id ===
            (config.experiment_id || parent.split("/").pop()),
        )
      : object(loopDocument);
    const loopResult = Array.isArray(loop?.results)
      ? loop.results.find((row: Doc) => row?.video === video)
      : undefined;
    const deferred =
      loop?.status === "metadata_complete" &&
      Array.isArray(loop.evaluation) &&
      loop.evaluation.length === 0 &&
      !!loopResult &&
      (!result.archive_id || loopResult.archive_id === result.archive_id);
    const evaluate = async (report: Doc | null, name: string) => {
      const checked = await checkEvaluation(
        report,
        files,
        synopsisCandidates.length === 1 ? synopsisCandidates[0] : undefined,
        blockedFiles,
        deferred,
      );
      if (blockedFiles.some((path) => path.endsWith(`/${name}`))) {
        checked.state = "stale";
        checked.notices.push("The report failed archive integrity checks.");
      }
      return checked;
    };
    const evaluations = {
      metadata: await evaluate(score, "score.json"),
      understanding: await evaluate(
        Object.keys(understanding).length ? understanding : null,
        "video_understanding_score.json",
      ),
    };
    const identitySource =
      typeof result.archive_id === "string" && result.archive_id
        ? "archive"
        : typeof attemptManifest.attempt_id === "string" &&
            attemptManifest.attempt_id
          ? "attempt"
          : manifest.run_id
            ? "legacy"
            : "local";
    if (identitySource === "archive") manifest.run_id = result.archive_id;
    else if (identitySource === "attempt")
      manifest.run_id = attemptManifest.attempt_id;
    if (historical)
      warnings.push(
        "Retained archive: variant.json belongs to the current experiment. Recorded artifact settings take precedence; the original configuration snapshot may be unavailable. Hardware CSVs from the current execution are excluded.",
      );
    if (!config.experiment_id)
      config.experiment_id =
        manifest.experiment_id ||
        parent.split("/").pop() ||
        "Imported experiment";
    if (!manifest.run_id)
      warnings.push(
        "Legacy archive: run identity is local to this import. Execution date is unavailable.",
      );
    runs.push({
      id: `${importId}:${folder}`,
      importId,
      folder,
      label: manifest.run_id || parent.split("/").pop() || folder,
      video,
      config,
      manifest,
      result,
      score,
      files,
      allFiles,
      warnings,
      experimentFolder: parent,
      historical,
      identitySource,
      attemptManifest,
      blockedFiles,
      evaluations,
    });
  }
  if (!runs.length)
    throw new Error(
      "No run folders found. Select a parent folder containing per-video *_audio.json, *_dialogue.json, *_vlm.json or *_llm.json artifacts.",
    );
  return runs;
}
export function findFrame(run: Run, path: string): SourceFile | undefined {
  const target = normalize(path);
  if (!target || target.split("/").includes("..")) return undefined;
  const base = `${archiveRoot(run)}/_cache/${run.video}/frames/`;
  const cachePart = target.match(
    /(?:^|\/)_cache\/([^/]+)\/frames\/([^/]+)\/(scene_\d+\/frame_\d+\.jpe?g)$/i,
  );
  const scopes = [
    run.manifest.run_id,
    run.attemptManifest?.attempt_id,
    ...(run.historical ? [] : [run.config.experiment_id]),
  ].filter(Boolean);
  const cachePath =
    cachePart && cachePart[1] === run.video && scopes.includes(cachePart[2])
      ? `${base}${cachePart[2]}/${cachePart[3]}`
      : undefined;
  const matches = run.allFiles.filter((source) => {
    const own = source.path.startsWith(`${run.folder}/`);
    const importedCache = source.path.startsWith(base);
    const validScope =
      importedCache &&
      scopes.some((scope) => source.path.startsWith(`${base}${scope}/`));
    return (
      !run.blockedFiles?.includes(source.path) &&
      (own || validScope) &&
      (source.path === target ||
        source.path.endsWith(`/${target}`) ||
        source.path === cachePath)
    );
  });
  return matches.length === 1 ? matches[0] : undefined;
}
function archiveRoot(run: Run): string {
  return (
    run.experimentFolder || run.folder.slice(0, run.folder.lastIndexOf("/"))
  )
    .split("/")
    .slice(0, -1)
    .join("/");
}

// Later frame exports may leave the failed capture manifest untouched.
// Only infer scene membership from the pipeline's exact cache hierarchy;
// filenames provide ordering, never video timestamps.
function recoverFrames(run: Run, windows: WindowData[], document: Doc) {
  const spans: Doc[] = Array.isArray(document.spans) ? document.spans : [];
  const base = `${archiveRoot(run)}/_cache/${run.video}/frames/`;
  const scopes = [
    run.manifest.run_id,
    run.attemptManifest?.attempt_id,
    ...(run.historical ? [] : [run.config.experiment_id]),
  ].filter(
    (scope): scope is string =>
      typeof scope === "string" &&
      !!scope &&
      !/[\\/]/.test(scope) &&
      scope !== "..",
  );
  const scope = scopes.find((scope) =>
    run.allFiles.some((source) => source.path.startsWith(`${base}${scope}/`)),
  );
  for (const window of windows) {
    const sceneNumber = window.windowNumber!;
    const span = spans.find((span) => span?.window === sceneNumber);
    // Do not attach a cache scene whose manifest describes another interval.
    if (
      span &&
      (seconds(span.start) !== window.start || seconds(span.end) !== window.end)
    )
      continue;
    if (!window.frames.length && scope) {
      const prefix = `${base}${scope}/scene_${String(sceneNumber).padStart(2, "0")}/`;
      window.frames = run.allFiles
        .filter(
          (source) =>
            source.path.startsWith(prefix) &&
            /^frame_\d+\.jpe?g$/i.test(source.path.slice(prefix.length)),
        )
        .map((source) => ({
          file: source.path,
          sample: Number(
            source.path.slice(prefix.length).match(/^frame_(\d+)/i)![1],
          ),
          recovered: true,
        }))
        .sort((a, b) => a.sample - b.sample);
    }
    if (window.frames.some((frame) => findFrame(run, frame.file))) {
      window.frameError = undefined;
    }
  }
}
export function mergeWindows(
  dialogue: Doc,
  vlm: Doc,
  frames: Doc,
  warnings: string[],
): WindowData[] {
  const ds: Doc[] = Array.isArray(dialogue.scenes)
    ? dialogue.scenes.filter((v: unknown) => v && typeof v === "object")
    : [];
  const vs: Doc[] = Array.isArray(vlm.scene_timeline)
    ? vlm.scene_timeline.filter((v: unknown) => v && typeof v === "object")
    : [];
  const base = ds.length ? ds : vs;
  const spans: Doc[] = Array.isArray(frames.spans)
    ? frames.spans.filter((v: unknown) => v && typeof v === "object")
    : [];
  const windows = base.map((d, index) => {
    const start = seconds(d.start_seconds ?? d.start_time),
      end = seconds(d.end_seconds ?? d.end_time);
    const visual =
      vs.find(
        (v) => seconds(v.start_time) === start && seconds(v.end_time) === end,
      ) || {};
    const frameSpan = spans.find(
      (f) =>
        f.window === index + 1 &&
        seconds(f.start) === start &&
        seconds(f.end) === end,
    );
    if (ds.length && vs.length && !Object.keys(visual).length)
      warnings.push(
        `Window ${index + 1}: VLM boundaries do not match dialogue boundaries.`,
      );
    if (spans.some((f) => f.window === index + 1) && !frameSpan)
      warnings.push(
        `Window ${index + 1}: frame boundaries do not match; frames were not attached.`,
      );
    return {
      start,
      end,
      windowNumber: index + 1,
      sceneId: vs.includes(visual)
        ? vlm.scene_timeline.indexOf(visual) + 1
        : undefined,
      visualRecovery:
        frameSpan?.visual_recovery &&
        typeof frameSpan.visual_recovery === "object"
          ? frameSpan.visual_recovery
          : undefined,
      sampling: frameSpan
        ? {
            clip_frames: frameSpan.clip_frames,
            clip_fps: frameSpan.clip_fps,
            sampled_frames: frameSpan.sampled_frames,
            sample_fps: frames.sample_fps,
            max_frames: frames.max_frames,
          }
        : undefined,
      dialogue: ds.length ? d : {},
      visual,
      frames: Array.isArray(frameSpan?.frames)
        ? frameSpan.frames.filter(
            (f: Doc) =>
              f &&
              typeof f === "object" &&
              Number.isFinite(f.timestamp_seconds) &&
              typeof f.file === "string",
          )
        : [],
      frameError: frameSpan?.error ? String(frameSpan.error) : undefined,
    };
  });
  if (vs.length && ds.length && ds.length !== vs.length)
    warnings.push(
      "Dialogue and VLM window counts differ. Inspect the original files.",
    );
  return windows.filter((w, index) => {
    const valid =
      Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start;
    if (!valid) warnings.push(`Window ${index + 1}: invalid time boundaries.`);
    return valid;
  });
}
export async function loadDetails(run: Run): Promise<Details> {
  const warnings = [...run.warnings];
  const trustedFiles = run.files.filter(
    (source) => !run.blockedFiles?.includes(source.path),
  );
  const read = async (suffix: string) =>
    json(
      trustedFiles.find((s) => s.path.endsWith(suffix)),
      warnings,
    );
  const [a, d, v, p, f, t, language] = await Promise.all(
    [
      "_audio.json",
      "_dialogue.json",
      "_vlm.json",
      "_llm.json",
      "_vlm_frames.json",
      "/timings.json",
      "_audio_language.json",
    ].map(read),
  );
  const dialogue = object(d),
    vlm = object(v),
    profile = object(p);
  let timings = object(t);
  if (!Array.isArray(timings.stages)) {
    const docs = await Promise.all(
      trustedFiles
        .filter((s) => s.path.endsWith("_timings.json"))
        .map((s) => json(s, warnings)),
    );
    timings = { stages: docs.filter((x) => x && !Array.isArray(x)) };
  }
  const synopsisCandidates = run.allFiles.filter(
    (s) =>
      s.path.endsWith(`/synopsis/${run.video}_summary.txt`) ||
      s.path === `synopsis/${run.video}_summary.txt`,
  );
  const synopsis =
    synopsisCandidates.length === 1
      ? await synopsisCandidates[0].file.text()
      : "";
  if (synopsisCandidates.length > 1)
    warnings.push(
      "Multiple reference synopses found. Import one unambiguous reference.",
    );
  timings.stages = (Array.isArray(timings.stages) ? timings.stages : [])
    .filter((s: Doc) => s && typeof s.stage === "string")
    .map((s: Doc) => ({
      ...s,
      spans: Array.isArray(s.spans)
        ? s.spans.filter((v: Doc) => v && typeof v.name === "string")
        : [],
    }));
  // CSVs live beside the per-video directories, scoped to this exact archive.
  const parent = run.historical
    ? run.folder
    : run.experimentFolder || run.folder.slice(0, run.folder.lastIndexOf("/"));
  const performanceSources = run.allFiles.filter(
    (source) =>
      !run.blockedFiles?.includes(source.path) &&
      [
        `${parent}/performance/${run.video}.csv`,
        `${parent}/performance/${run.video}_vram.csv`,
        // Individual-file selection retains one video's files in a flat folder.
        ...(run.folder === "local-import/single-run/video"
          ? [
              `${run.folder}/${run.video}.csv`,
              `${run.folder}/${run.video}_vram.csv`,
            ]
          : []),
      ].includes(source.path),
  );
  const hardware: HardwareData = { spans: [], samples: [] };
  const deviceSource = run.allFiles.find(
    (s) => s.path === `${parent}/performance/device.json`,
  );
  if (deviceSource) {
    const device = object(await json(deviceSource, warnings));
    hardware.device = {
      recorded_at:
        typeof device.recorded_at === "string" ? device.recorded_at : undefined,
      cuda_version:
        typeof device.cuda_version === "string"
          ? device.cuda_version
          : undefined,
      devices: (Array.isArray(device.devices) ? device.devices : [])
        .filter((d: Doc) => d && typeof d.name === "string")
        .map((d: Doc) => ({
          name: d.name,
          total_memory_mib: measurement(d.total_memory_mib),
        })),
      host: {
        cpu_model:
          typeof device.host?.cpu_model === "string"
            ? device.host.cpu_model
            : undefined,
        cpu_count: measurement(device.host?.cpu_count),
        ram_total_mib: measurement(device.host?.ram_total_mib),
      },
    };
  }
  for (const source of performanceSources) {
    const notices: string[] = [];
    try {
      const text = await source.file.text();
      if (source.path.endsWith(`/${run.video}_vram.csv`))
        hardware.samples = parseResourceCsv(text, notices);
      else
        hardware.spans = parsePerformanceCsv(
          text,
          {
            experiment: run.config.experiment_id,
            video: run.video,
          },
          notices,
        );
    } catch (e) {
      notices.push(e instanceof Error ? e.message : "Could not read CSV");
    }
    warnings.push(...notices.map((notice) => `${source.path}: ${notice}`));
  }
  const jsonSpans = timings.stages.flatMap((stage: Doc) =>
    stage.spans.map((span: Doc) => ({
      ...timestampRange(span.started_at, span.ended_at),
      ...(typeof span.model_id === "string" ? { modelId: span.model_id } : {}),
      ...(Number.isInteger(span.attempt) && span.attempt >= 1
        ? { attempt: span.attempt }
        : {}),
      stage: stage.stage,
      name: span.name,
      window: measurement(span.window),
      seconds: measurement(span.seconds),
      reserved: measurement(span.vram_reserved_mib),
      allocated: measurement(span.vram_allocated_mib),
    })),
  );
  if (!hardware.spans.length) hardware.spans = jsonSpans;
  else {
    const used = new Set<number>();
    hardware.spans = hardware.spans.map((span) => {
      const index = jsonSpans.findIndex(
        (s: typeof span, i: number) =>
          !used.has(i) &&
          s.stage === span.stage &&
          s.name === span.name &&
          s.window === span.window,
      );
      if (index < 0) return span;
      used.add(index);
      const original = jsonSpans[index];
      return {
        ...span,
        ...(original.modelId ? { modelId: original.modelId } : {}),
        ...(original.attempt ? { attempt: original.attempt } : {}),
        ...(span.startedAt === undefined && original.startedAt !== undefined
          ? { startedAt: original.startedAt, endedAt: original.endedAt }
          : {}),
      };
    });
  }
  // CSV-only timings retain per-operation durations, without inventing stage walls.
  if (!timings.stages.length && hardware.spans.length) {
    timings.stages = [...new Set(hardware.spans.map((s) => s.stage))].map(
      (stage) => ({
        stage,
        spans: hardware.spans
          .filter((s) => s.stage === stage)
          .map((s) => ({
            name: s.name,
            window: s.window,
            seconds: s.seconds ?? undefined,
            ...(s.startedAt !== undefined
              ? {
                  started_at: new Date(s.startedAt).toISOString(),
                  ended_at: new Date(s.endedAt!).toISOString(),
                }
              : {}),
            vram_reserved_mib: s.reserved,
            vram_allocated_mib: s.allocated,
          })),
      }),
    );
  }
  if (d && !Array.isArray((d as Doc).scenes))
    warnings.push("Dialogue artifact: expected scenes array.");
  if (v && !Array.isArray((v as Doc).scene_timeline))
    warnings.push("VLM artifact: expected scene_timeline array.");
  if (Array.isArray(a))
    for (const line of a) {
      if (line && typeof line === "object" && typeof line.speaker !== "string")
        line.speaker = "UNKNOWN";
    }
  const frameDocument = object(f);
  if (
    Array.isArray(frameDocument.spans) &&
    frameDocument.spans.some(
      (span: Doc) =>
        Array.isArray(span?.frames) &&
        span.frames.some(
          (frame: Doc) =>
            typeof frame?.file === "string" &&
            frame.file.includes(`/frames/${run.config.experiment_id}/`),
        ),
    )
  ) {
    warnings.push(
      "Frame paths are configuration-scoped. Repeating this configuration may overwrite earlier frame evidence; immutable run-specific paths are recommended.",
    );
  }
  const windows = mergeWindows(dialogue, vlm, frameDocument, warnings);
  recoverFrames(run, windows, frameDocument);
  if (a && !Array.isArray(a))
    warnings.push("Audio artifact: expected an array of transcript lines.");
  return {
    audio: Array.isArray(a)
      ? a.filter(
          (l: Doc) =>
            l &&
            typeof l.text === "string" &&
            Number.isFinite(seconds(l.start_timestamp)) &&
            Number.isFinite(seconds(l.end_timestamp)),
        )
      : [],
    dialogue,
    vlm,
    profile,
    timings,
    hardware,
    windows,
    synopsis,
    audioLanguage:
      typeof object(language).language === "string"
        ? object(language).language
        : undefined,
    metadataLanguage:
      typeof (vlm.metadata_language ?? dialogue.metadata_language) === "string"
        ? (vlm.metadata_language ?? dialogue.metadata_language)
        : undefined,
    sources: [
      ...run.files,
      ...performanceSources.filter((s) => !run.files.includes(s)),
      ...(deviceSource ? [deviceSource] : []),
      ...run.allFiles.filter(
        (s) =>
          s.path === `${run.experimentFolder || parent}/variant.json` ||
          s.path === `${run.experimentFolder || parent}/run.json`,
      ),
      ...synopsisCandidates,
    ],
    warnings,
  };
}
