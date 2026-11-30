# OpenEnricher Experiment Explorer

A browser-local Next.js viewer for OpenEnricher pipeline archives. Inspect scene windows, sampled frames, diarized transcripts, metadata, evaluator reports and processing durations. Compare two executions of the same video, including repeats of one configuration.

## Run locally

Requires Node.js 20.9+ (Node 24 recommended).

```sh
npm ci
npm run dev
```

Open http://localhost:3000 and enter **1234**. This fixed client-side password is a convenience screen, not authentication. The workspace starts empty. Import an archive folder to inspect its results; no example dataset is bundled.

## Import pipeline results

Choose **Import folder** and select a common parent folder containing original archives and optional synopsis/frame files:

```text
export/
  synopsis/<video>_summary.txt
  runs/local/
    <experiment-or-run>/
      variant.json
      run.json                   # optional legacy identity file
      performance/               # optional hardware and operation metrics
        <video>.csv
        <video>_vram.csv
        device.json             # optional GPU/CPU/RAM snapshot
      <video>/
        result.json
        score.json
        video_understanding_score.json  # optional independent scene assessment
        <video>_manifest.json     # optional accepted-artifact manifest
        timings.json
        <video>_audio.json
        <video>_audio_language.json
        <video>_dialogue.json
        <video>_vlm.json
        <video>_vlm_frames.json   # optional
        <video>_llm.json
      _previous/<video>.<archive-id>/  # retained per-video archives
    loop_summary.json
    _cache/<video>/frames/<experiment>/scene_01/frame_01.jpg
```

The importer retains the pipeline’s JSON formats and supports older exports. `result.json.archive_id` identifies an execution, followed by the optional attempt manifest’s `attempt_id`, legacy `run.json.run_id`, then a session-local identity. Source fingerprints allow comparison of identical videos with different filenames. Conflicting fingerprints are shown when filenames match.

Declared `archived_files`, `artifact_sha256` and attempt-manifest artifacts are checked against imported file bytes and sizes. Missing or conflicting artifacts produce notices. Corrupt and unaccepted stage files are excluded from their panels, while their raw files remain inspectable.

Repository-relative and custom absolute cache paths resolve by their unique `_cache/<video>/frames/<known-scope>/...` suffix within the imported archive. Select a common parent that includes `_cache` and `synopsis` to retain images and references. Input may be incomplete; unavailable artifacts and malformed JSON produce notices.

Retained archives under `<experiment>/_previous/` use their own JSON timings and recorded settings. The backend currently retains the per-video folder but overwrites experiment-level hardware CSVs and configuration snapshots on reruns. The viewer therefore excludes current CSVs, device snapshots and mutable experiment-scoped frames from historical runs. A historical `performance/` snapshot inside its own retained folder is supported. Original hardware samples cannot be recovered when the backend did not preserve them.

JPEGs generated after a failed capture are also supported: include them under `_cache/<video>/frames/<experiment_id>/scene_01/frame_01.jpg` (or use a run ID instead of the experiment ID for immutable evidence), then reimport the folder. When a scene has no indexed samples, the viewer discovers `frame_<number>.jpg` / `.jpeg` files and orders them numerically, even if `_vlm_frames.json` is absent or records a capture error. An available recovered image suppresses the old capture error in the scene panel; the original JSON remains inspectable. Recovery never overrides conflicting scene boundaries. Without indexed timestamps, recovered images can be browsed but have no dialogue synchronization; timestamps are not guessed from filenames. An existing frame index retains its recorded timestamps.

Import one folder at a time. Additional folders can be imported into the same workspace, keeping repeated executions distinct.

Data stays in tab memory and is not uploaded or saved in a database. Refreshing requires selecting the files again. Folder imports are snapshots; use reimport to see subsequent pipeline updates. Clear all imports returns to the empty catalog. Locking hides the workspace without discarding its current imports.

### Repeated runs

Current OpenEnricher exports assign an `archive_id` to each per-video `result.json` and retain earlier video folders in `_previous`. Importing the same archive ID again asks whether to replace its artifacts. A new archive ID keeps repeated executions distinct, even under one configuration.

Older snapshots can optionally supply `run.json` in the experiment directory with `run_id`, `experiment_id`, `started_at` and `source_commit`. Archives without either stable identifier receive a session-local identity. Frame evidence should use immutable archive- or attempt-scoped paths when it must survive a rerun.

### Interpreting evidence

- Scenes are the pipeline's fixed analysis windows, not detected cuts.
- Transcript speaker IDs are preserved. No character identities are guessed.
- Missing frames display an unavailable state, with no invented samples or timestamps. Frame indexes use `spans[].window`, boundaries and `frames[].timestamp_seconds` / `file`; later JPEG exports can be browsed without timestamps as described above.
- Transcript clicks select an inspection instant and the nearest frame; subtitles apply only at the selected instant.
- Evaluator errors and parse failures are excluded from score comparisons, even when the report contains fallback numerical scores.
- Timestamped exports provide `started_at` / `ended_at` on stage and operation JSON documents and operation CSV rows, and `timestamp` on hardware CSV samples. Performance uses those ISO 8601 clocks for stage envelopes, individual windows, gaps and overlapping operations. The first hardware timestamp anchors the sample clock; actual sample timestamps preserve polling drift. Each execution has its own relative origin when compared side by side.
- Cached stages retain their original durations and peaks. Their historical timestamps are excluded from the active execution timeline. Older exports show phase duration composition and their available hardware sampling grid. Stage wall durations remain separate from operation sums, which can include overlapping spans.
- Import the experiment folder to include `performance/<video>.csv`, `performance/<video>_vram.csv` and optional `performance/device.json`. Hardware CSVs support `timestamp,t_seconds,vram_device_mib,ram_mib,cpu_cores` and the previous formats without timestamps or RAM/CPU. Device snapshots show visible GPUs, CPU, logical CPU count, host RAM and CUDA version. Original JSON and CSV sources remain inspectable.
- Moving across a chart updates a shared cursor across the traces and all resource charts. Focus a resource chart and use arrow keys, Home or End for keyboard inspection. A/B charts are in separate columns with common scales. Sample gaps remain empty; unavailable readings display a dash. Timestamped samples support stage labels at the inspected instant. Legacy samples retain their own elapsed-time origin when clock alignment is unavailable.
- Device VRAM includes activity from all processes on the busiest visible GPU. RAM tracks process resident memory; CPU tracks average busy cores between samples and is absent on the first sample. Memory values use GiB, converted from CSV MiB by dividing by 1024. Operation peaks come from PyTorch's allocator.
- Comparison sections share one heading and one grid row for the two executions across Scenes, Overview, Evaluation, Performance and Pipeline. Cards grow together to keep subsequent sections aligned. On smaller screens, each row stacks A then B.
- The pipeline diagram documents known dependencies. It is not an exported DAG or execution schedule.
- Video playback is outside this first release.

## Verify and export

```sh
npm test
npm run typecheck
npm run build
```

The `out/` directory is a standalone static site. To build for the repository's GitHub Pages path:

```sh
NEXT_PUBLIC_BASE_PATH=/open-enricher-frontend npm run build
```

The supplied GitHub Actions workflow builds and deploys pushes to `main` (or manual dispatch). Enable **Settings → Pages → Source: GitHub Actions** in the frontend repository. Publishing requires a plan/repository configuration that supports Pages. No backend repository access or credentials are needed. Only application code and self-hosted UI fonts are deployed; imported files are never included in the build.

Query parameters retain tab, window, video, stable run ID and comparison. After a reload, import the matching archives again to restore selection. Legacy import identities are session-local.

See [DESIGN_PROPOSAL.md](DESIGN_PROPOSAL.md) for the agreed scope and proposed optional pipeline improvements.

## Evaluation reports

The **Evaluation** tab contains the reference synopsis, generated plot, RecSys assessment (`score.json`) and independent video-understanding assessment (`video_understanding_score.json`). Findings link to the cited scene window and retain source quotes. Reports with conflicting content fingerprints are excluded from score comparisons. See [docs/EVALUATION.md](docs/EVALUATION.md) for states, provenance verification and citations.

## Narration and scene evidence

Scenes separates LLM scene narration (`description` in a narrated timeline), original VLM observations (`visual_description`) and local dialogue summaries (`dialogue_description` or dialogue scene `description`). Earlier exports retain their original scene descriptions. Narration is detected from the timeline rather than configuration alone.

Selected `dialogue_exchanges` retain importance order, local line IDs, exact timestamps, speaker labels and text. Clicking an utterance selects its inspection time and nearest sampled frame; transcript highlights match time and text across window-local IDs. Full-visual narration settings distinguish exchanges retained for inspection from inputs used by the narrator.

Frame sampling details and `visual_recovery` diagnostics show the actual sampled evidence and invalid VLM responses, including repeated frame timestamps. Audio language and generated-metadata language are displayed separately. Pipeline uses the recorded VLM memory and narration context; Performance labels scene narration and dialogue-summary retries without inventing extra measured spans. Dedicated views for BaSSL, TalkNet, Q-Former and InsightFace are outside this update.

## Link after GitHub Pages deployment

https://napolitanodario.github.io/open-enricher-frontend/

Development preview: https://napolitanodario.github.io/open-enricher-frontend/dev/

See [Development preview](docs/DEVELOPMENT_PREVIEW.md) for branches and deployment updates.
