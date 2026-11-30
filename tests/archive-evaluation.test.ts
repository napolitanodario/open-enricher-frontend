import { test } from "node:test";
import assert from "node:assert/strict";
import {
  importFiles,
  loadDetails,
  findFrame,
  mergeWindows,
  type Doc,
} from "../lib/data";
import {
  assessment,
  evaluationState,
  hashBytes,
  sha256,
  scoreComparable,
} from "../lib/evaluation";
import {
  sameSource,
  sourceMismatch,
  sceneSettings,
  selectedExchanges,
  matchingLine,
  evidenceWindow,
} from "../lib/scene";

function file(path: string, data: unknown): File {
  const f = new File(
    [typeof data === "string" ? data : JSON.stringify(data)],
    path.split("/").pop()!,
  );
  Object.defineProperty(f, "webkitRelativePath", { value: path });
  return f;
}
const root = "export/runs/local";
const experiment = `${root}/13-narrate-exchanges`;
const folder = `${experiment}/movie.mkv`;
const scene = {
  start_time: "00:00:00",
  end_time: "00:04:00",
  description: "Narrated scene",
  visual_description: "A person enters the room",
  dialogue_description: "An invitation",
};
const vlm = {
  scene_timeline: [scene],
  narrate_from_visual: true,
  vlm_memory_scenes: 0,
  visual_only: true,
  narration_context_scenes: 3,
  metadata_language: "it",
};
const exchanges = [
  [
    {
      line_id: 1,
      start_timestamp: "00:00:08.500",
      end_timestamp: null,
      speaker: "SPEAKER_01",
      text: "Come in.",
    },
  ],
  [
    {
      line_id: 9,
      start_timestamp: 100,
      end_timestamp: 101,
      speaker: "SPEAKER_00",
      text: "Thank you.",
    },
  ],
];
function understanding(extra: Doc = {}) {
  return {
    task: "video_understanding",
    status: "success",
    scored: true,
    overall: 4,
    method: {
      provider: "codex",
      model: "model",
      rubric: "video_understanding_v2",
      aggregation: "unweighted_mean",
    },
    dimensions: Object.fromEntries(
      [
        "event_coverage",
        "factual_fidelity",
        "chronology_and_causality",
        "scene_grounding",
      ].map((key) => [key, { score: 4, note: "Supported" }]),
    ),
    findings: [
      {
        kind: "supported",
        claim: "Arrival",
        synopsis_quote: "He arrives.",
        evidence: [
          {
            scene_id: 1,
            start_time: scene.start_time,
            end_time: scene.end_time,
            quote: "A person enters",
          },
        ],
      },
    ],
    ...extra,
  };
}
test("result archive identity takes precedence and accepted artifacts use exact byte checksums", async () => {
  const timeline = file(`${folder}/movie.mkv_vlm.json`, vlm);
  const runFiles = [
    timeline,
    file(`${experiment}/run.json`, { run_id: "old-id" }),
    file(`${folder}/movie.mkv_manifest.json`, {
      attempt_id: "attempt",
      artifacts: [
        {
          name: timeline.name,
          sha256: await sha256(timeline),
          bytes: timeline.size,
        },
      ],
    }),
    file(`${folder}/result.json`, {
      video: "movie.mkv",
      archive_id: "archive",
      archived_files: [timeline.name],
      artifact_sha256: { [timeline.name]: await sha256(timeline) },
    }),
  ];
  const [run] = await importFiles(runFiles, "one");
  const [reimport] = await importFiles(runFiles, "two");
  assert.equal(run.manifest.run_id, "archive");
  assert.equal(run.identitySource, "archive");
  assert.equal(run.manifest.run_id, reimport.manifest.run_id);
  assert.equal(run.attemptManifest?.attempt_id, "attempt");
  assert.deepEqual(run.blockedFiles, []);
  assert.equal((await loadDetails(run)).windows.length, 1);
});
test("attempt identity works without result.json and corrupted or unaccepted stage files stay inspectable", async () => {
  const [run] = await importFiles(
    [
      file(`${folder}/movie.mkv_vlm.json`, vlm),
      file(`${folder}/movie.mkv_llm.json`, { should_not_appear: true }),
      file(`${folder}/movie.mkv_manifest.json`, {
        attempt_id: "attempt-only",
        artifacts: [
          { name: "movie.mkv_vlm.json", sha256: "0".repeat(64) },
          { name: "missing.json", sha256: "1".repeat(64) },
        ],
      }),
    ],
    "one",
  );
  assert.equal(run.identitySource, "attempt");
  assert.equal(run.manifest.run_id, "attempt-only");
  const details = await loadDetails(run);
  assert.deepEqual(details.vlm, {});
  assert.deepEqual(details.profile, {});
  assert.equal(details.sources.length, 3);
  assert.ok(run.warnings.some((w) => w.includes("checksum")));
  assert.ok(run.warnings.some((w) => w.includes("missing.json")));
  assert.ok(run.warnings.some((w) => w.includes("accepted artifact")));
});
test("retained archives never borrow current hardware or mutable frame evidence", async () => {
  const old = `${experiment}/_previous/movie.mkv.old`;
  const cache = `${root}/_cache/movie.mkv/frames`;
  const files = [
    file(`${experiment}/variant.json`, {
      experiment_id: "13-narrate-exchanges",
      vlm_memory_scenes: 99,
      narrate_full_visual_without_exchanges: true,
    }),
    file(`${old}/result.json`, { video: "movie.mkv", archive_id: "old" }),
    file(`${old}/movie.mkv_vlm.json`, vlm),
    file(`${old}/timings.json`, {
      stages: [
        {
          stage: "vlm",
          wall_seconds: 7,
          spans: [{ name: "vlm_generate", seconds: 6, window: 1 }],
        },
      ],
    }),
    file(
      `${experiment}/performance/movie.mkv_vram.csv`,
      "t_seconds,vram_device_mib\n0,1234\n",
    ),
    file(`${experiment}/performance/device.json`, {
      host: { cpu_model: "current machine" },
    }),
    file(`${cache}/13-narrate-exchanges/scene_01/frame_01.jpg`, "current"),
    file(`${cache}/old/scene_01/frame_01.jpg`, "old"),
  ];
  const [run] = await importFiles(files, "one");
  const details = await loadDetails(run);
  assert.equal(run.config.experiment_id, "13-narrate-exchanges");
  assert.equal(run.historical, true);
  assert.equal(details.hardware.samples.length, 0);
  assert.equal(details.hardware.device, undefined);
  assert.equal(details.hardware.spans[0].seconds, 6);
  assert.equal(
    details.windows[0].frames[0].file,
    `${cache}/old/scene_01/frame_01.jpg`,
  );
  assert.equal(
    findFrame(run, `${cache}/13-narrate-exchanges/scene_01/frame_01.jpg`),
    undefined,
  );
  assert.equal(sceneSettings(run, details).memory, 0);
  assert.equal(sceneSettings(run, details).fullVisual, undefined);
  assert.ok(details.warnings.some((w) => w.includes("Retained archive")));
  const [withSnapshot] = await importFiles(
    [
      ...files,
      file(
        `${old}/performance/movie.mkv_vram.csv`,
        "t_seconds,vram_device_mib\n0,200\n",
      ),
    ],
    "two",
  );
  assert.equal((await loadDetails(withSnapshot)).hardware.samples.length, 1);
});
test("understanding provenance uses raw timeline bytes and Python-normalized synopsis text", async () => {
  const timeline = file(
    `${folder}/movie.mkv_vlm.json`,
    JSON.stringify(vlm, null, 2) + "\n",
  );
  const report = understanding({
    timeline_sha256: await sha256(timeline),
    synopsis_sha256: await hashBytes(
      new TextEncoder().encode("He arrives.\nThey talk.").buffer,
    ),
  });
  const files = [
    timeline,
    file(`${folder}/video_understanding_score.json`, report),
    file(
      "export/synopsis/movie.mkv_summary.txt",
      " \r\nHe arrives.\r\nThey talk.\r\n",
    ),
  ];
  const [run] = await importFiles(files, "one");
  assert.equal(assessment(run, "understanding").state, "valid");
  assert.deepEqual(assessment(run, "understanding").notices, []);
  const [changed] = await importFiles(
    [file(timeline.webkitRelativePath, JSON.stringify(vlm)), ...files.slice(1)],
    "two",
  );
  assert.equal(assessment(changed, "understanding").state, "stale");
  assert.equal(
    scoreComparable(
      assessment(run, "understanding"),
      assessment(changed, "understanding"),
    ),
    false,
  );
  assert.ok(
    assessment(changed, "understanding").notices.some((n) =>
      n.includes("Timeline differs"),
    ),
  );
});
test("degraded, unscored, failed and explicitly deferred reports remain distinct", async () => {
  assert.equal(
    evaluationState({
      status: "degraded",
      scored: false,
      overall: 1,
      error: "Optional feature failed",
    }),
    "degraded",
  );
  assert.equal(
    evaluationState({ status: "failed", scored: false, overall: 1 }),
    "failed",
  );
  assert.equal(
    evaluationState({ status: "success", scored: false }),
    "unscored",
  );
  assert.equal(evaluationState(understanding({ dimensions: {} })), "failed");
  const files = [
    file(`${experiment}/variant.json`, {
      experiment_id: "13-narrate-exchanges",
    }),
    file(`${folder}/result.json`, {
      video: "movie.mkv",
      archive_id: "current",
    }),
    file(`${root}/loop_summary.json`, [
      {
        experiment_id: "13-narrate-exchanges",
        status: "metadata_complete",
        results: [{ video: "movie.mkv", archive_id: "current" }],
        evaluation: [],
      },
    ]),
  ];
  const [run] = await importFiles(files, "one");
  assert.equal(assessment(run).state, "deferred");
  assert.equal(assessment(run, "understanding").state, "deferred");
  const [old] = await importFiles(
    [
      file(`${folder}/result.json`, {
        video: "movie.mkv",
        archive_id: "older",
      }),
      ...files.filter((f) => !f.name.endsWith("result.json")),
    ],
    "two",
  );
  assert.equal(assessment(old).state, "missing");
});
test("score deltas require compatible evaluation methods and references", () => {
  const a = {
    state: "valid" as const,
    report: understanding({ synopsis_sha256: "a" }),
    notices: [],
  };
  assert.equal(
    scoreComparable(a, {
      ...a,
      report: understanding({ synopsis_sha256: "a" }),
    }),
    true,
  );
  for (const report of [
    understanding({ synopsis_sha256: "b" }),
    understanding({ method: { provider: "other" } }),
    understanding({ method: { rubric: "v3" } }),
    understanding({ method: { model: "other-model" } }),
  ])
    assert.equal(scoreComparable(a, { ...a, report }), false);
});
test("narration settings and selected exchanges preserve meaning, rank and window-local line IDs", async () => {
  const [run] = await importFiles(
    [
      file(`${experiment}/variant.json`, {
        narrate_from_visual: true,
        select_dialogue_exchanges: true,
      }),
      file(`${folder}/movie.mkv_vlm.json`, {
        ...vlm,
        scene_timeline: [{ ...scene, dialogue_exchanges: exchanges }],
      }),
      file(`${folder}/movie.mkv_audio_language.json`, { language: "en" }),
    ],
    "one",
  );
  const details = await loadDetails(run);
  assert.equal(details.audioLanguage, "en");
  assert.equal(details.metadataLanguage, "it");
  assert.equal(sceneSettings(run, details).narrated, true);
  assert.equal(sceneSettings(run, details).context, 3);
  assert.equal(
    sceneSettings(run, {
      vlm: { scene_timeline: [{ description: "Old VLM" }] },
      dialogue: {},
    }).narrated,
    false,
  );
  const selected = selectedExchanges(details.windows[0]);
  assert.deepEqual(selected, exchanges);
  assert.equal(
    matchingLine(selected[0][0], { ...selected[0][0], line_id: 500 }),
    true,
  );
  assert.equal(
    matchingLine(selected[0][0], { ...selected[0][0], start_timestamp: 249 }),
    false,
  );
});
test("citations resolve original VLM scene IDs with exact boundaries and matching source text", () => {
  const second = { ...scene, start_time: "00:04:00", end_time: "00:08:00" };
  const windows = mergeWindows(
    { scenes: [second, scene] },
    { scene_timeline: [scene, second] },
    {},
    [],
  );
  assert.equal(windows[0].sceneId, 2);
  const evidence = {
    scene_id: 2,
    start_time: "00:04:00",
    end_time: "00:08:00",
    quote: "A person  enters",
  };
  assert.equal(evidenceWindow(windows, evidence), windows[0]);
  assert.equal(
    evidenceWindow(windows, { ...evidence, scene_id: 1 }),
    undefined,
  );
  assert.equal(
    evidenceWindow(windows, { ...evidence, end_time: "00:07:59" }),
    undefined,
  );
  assert.equal(
    evidenceWindow(windows, { ...evidence, quote: "Invented event" }),
    undefined,
  );
});
test("custom-root frame paths stay within the imported video and preserve duplicate sampler timestamps and recovery", async () => {
  const image = `${root}/_cache/movie.mkv/frames/13-narrate-exchanges/scene_01/frame_01.jpg`;
  const frame = {
    file: "/cluster/custom/_cache/movie.mkv/frames/13-narrate-exchanges/scene_01/frame_01.jpg",
    index: 0,
    sample: 1,
    timestamp_seconds: 0,
  };
  const recovery = {
    method: "individual_fields",
    invalid_responses: ["invalid model response"],
  };
  const [run] = await importFiles(
    [
      file(`${experiment}/variant.json`, {
        experiment_id: "13-narrate-exchanges",
      }),
      file(`${folder}/movie.mkv_vlm.json`, vlm),
      file(image, "image"),
      file(`${folder}/movie.mkv_vlm_frames.json`, {
        max_frames: 40,
        sample_fps: 1,
        spans: [
          {
            window: 1,
            start: 0,
            end: 240,
            frames: [frame, { ...frame, sample: 2 }],
            visual_recovery: recovery,
            sampled_frames: 2,
            clip_frames: 1,
            clip_fps: 1,
          },
        ],
      }),
    ],
    "one",
  );
  const details = await loadDetails(run);
  assert.ok(findFrame(run, frame.file));
  assert.equal(
    findFrame(run, frame.file.replace("movie.mkv/frames", "other.mkv/frames")),
    undefined,
  );
  assert.equal(
    findFrame(run, frame.file.replace("/scene_01/", "/../scene_01/")),
    undefined,
  );
  assert.equal(details.windows[0].frames.length, 2);
  assert.equal(details.windows[0].frames[1].timestamp_seconds, 0);
  assert.deepEqual(details.windows[0].visualRecovery, recovery);
  assert.equal(details.windows[0].frameError, undefined);
});
test("comparison recognizes renamed identical inputs and flags conflicting source fingerprints", async () => {
  const runs = await importFiles(
    [
      file(`${experiment}/a.mkv/result.json`, {
        video: "a.mkv",
        source_fingerprint: "same",
      }),
      file(`${experiment}/b.mkv/result.json`, {
        video: "renamed.mkv",
        source_fingerprint: "same",
      }),
      file(`${experiment}/other/result.json`, {
        video: "a.mkv",
        source_fingerprint: "different",
      }),
    ],
    "one",
  );
  assert.equal(sameSource(runs[0], runs[1]), true);
  assert.equal(sourceMismatch(runs[0], runs[1]), false);
  assert.equal(sameSource(runs[0], runs[2]), true);
  assert.equal(sourceMismatch(runs[0], runs[2]), true);
});
test("archive-generated aggregate timings need no entry in the pipeline attempt manifest", async () => {
  const timeline = file(`${folder}/movie.mkv_vlm.json`, vlm);
  const timings = file(`${folder}/timings.json`, {
    stages: [{ stage: "vlm", wall_seconds: 9, spans: [] }],
  });
  const [run] = await importFiles(
    [
      timeline,
      timings,
      file(`${folder}/movie.mkv_manifest.json`, {
        attempt_id: "attempt",
        artifacts: [
          {
            name: timeline.name,
            sha256: await sha256(timeline),
            bytes: timeline.size,
          },
        ],
      }),
      file(`${folder}/result.json`, {
        video: "movie.mkv",
        archived_files: [timeline.name, timings.name],
        artifact_sha256: {
          [timeline.name]: await sha256(timeline),
          [timings.name]: await sha256(timings),
        },
      }),
    ],
    "one",
  );
  assert.deepEqual(run.blockedFiles, []);
  assert.equal((await loadDetails(run)).timings.stages[0].wall_seconds, 9);
});
