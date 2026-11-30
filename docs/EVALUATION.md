# Evaluation reports

The Evaluation tab displays imported provider assessments alongside the reference synopsis and generated plot. All processing stays in the browser; the viewer requires no provider credentials.

## Independent assessments

- `score.json` evaluates the RecSys profile with the report’s dimension weights and usability thresholds. Degraded profiles and explicitly unscored reports have their own states.
- `video_understanding_score.json` evaluates the scene timeline against the synopsis. Its four dimensions are event coverage, factual fidelity, chronology and causality, and scene grounding. The overall score is their unweighted mean. This assessment has no RecSys usability threshold.

Provider, model, rubric and aggregation are displayed from each report. Comparisons keep the assessments separate. Numerical differences require valid reports and compatible known provider, model, rubric, aggregation and synopsis fingerprints. Conflicting video source fingerprints also suppress score differences. Older reports remain supported, with a provenance notice where fingerprints are absent.

## Findings and scene citations

Video-understanding findings can be filtered by `supported`, `partial`, `contradicted`, `missing` and `unverifiable`. Reference quotes and scene quotes retain their original language.

A scene link opens the cited execution and analysis window in Scenes, displaying the provider’s quote under Evaluation evidence. Resolution checks the original, one-based VLM scene ID, recorded start/end bounds and quoted scene text. The link identifies the complete window; it does not infer the instant at which an event occurred. Missing reference events have no scene link. Links from stale or failed reports are disabled.

## Input verification

When supplied, `timeline_sha256` is checked against the original VLM file bytes. `synopsis_sha256` uses UTF-8 text with universal newline conversion and surrounding whitespace stripped, matching the Python synopsis loader. Different fingerprints mark the report as stale and exclude its score from comparisons. Missing inputs produce a notice rather than a claim that verification succeeded.

Archive-level checksums and optional attempt manifests are also checked. Files that fail integrity checks remain accessible through Inspect original artifacts but are excluded from trusted views.

## Updating reports

1. Run extraction and evaluation in OpenEnricher.
2. Import their common parent folder, including per-video reports and `synopsis/<video>_summary.txt`.
3. Read both assessments in Evaluation; compare runs in aligned columns.
4. Reimport after the pipeline writes updated files.

Missing, deferred, failed, degraded, unscored and stale reports are presented separately. Deferred evaluation requires an explicit matching `metadata_complete` entry in the experiment loop summary. A fallback numeric value in a failed report never becomes a quality measurement.
