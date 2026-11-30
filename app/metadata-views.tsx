"use client";
import { useState } from "react";
import {
  AlignedSection,
  ColumnHeadings,
  MetadataField,
  TextValue,
  ViewEntry,
} from "./comparison-layout";
import { clock, seconds, type Doc } from "@/lib/data";
import {
  assessment,
  evaluationLabels,
  scoreComparable,
  type Evaluation,
  type EvaluationKind,
} from "@/lib/evaluation";
import { sameSource, sourceMismatch, evidenceWindow } from "@/lib/scene";

export function OverviewView({ entries }: { entries: ViewEntry[] }) {
  const fields = [
    [
      "Narrative hook",
      (e: ViewEntry) => e.details.profile.content_summary?.narrative_hook,
    ],
    [
      "Visual style",
      (e: ViewEntry) => e.details.profile.content_summary?.visual_style,
    ],
    [
      "Primary genre",
      (e: ViewEntry) => e.details.profile.recsys_metadata?.primary_genre,
    ],
    ["Pacing", (e: ViewEntry) => e.details.profile.recsys_metadata?.pacing],
    [
      "Target audience",
      (e: ViewEntry) => e.details.profile.audience_profiling?.target_age_group,
    ],
  ] as const;
  const tags = [
    [
      "Subgenres",
      (e: ViewEntry) => e.details.profile.recsys_metadata?.sub_genres,
    ],
    ["Mood", (e: ViewEntry) => e.details.profile.recsys_metadata?.mood],
    [
      "Semantic tags",
      (e: ViewEntry) => e.details.profile.search_and_discovery?.semantic_tags,
    ],
    [
      "Topics",
      (e: ViewEntry) => e.details.profile.search_and_discovery?.main_topics,
    ],
    [
      "Viewer interests",
      (e: ViewEntry) => e.details.profile.audience_profiling?.viewer_interests,
    ],
  ] as const;
  return (
    <>
      <div className="section-heading">
        <div>
          <p className="eyebrow">WHOLE-VIDEO OUTPUT</p>
          <h2>Beyond individual scenes</h2>
        </div>
      </div>
      <ColumnHeadings entries={entries} />
      <MetadataField
        title="Profile status"
        entries={entries}
        values={entries.map(
          (e) =>
            e.run.attemptManifest?.profile_kind ??
            e.details.profile.profile_kind ??
            e.run.result.status,
        )}
      />
      <MetadataField
        title="Audio language"
        entries={entries}
        values={entries.map((e) => e.details.audioLanguage)}
      />
      <MetadataField
        title="Generated metadata language"
        entries={entries}
        values={entries.map((e) => e.details.metadataLanguage)}
      />
      {fields.map(([title, get]) => (
        <MetadataField
          key={title}
          title={title}
          entries={entries}
          values={entries.map(get)}
          className={title === "Narrative hook" ? "narrative-section" : ""}
        />
      ))}
      {tags.map(([title, get]) => (
        <MetadataField
          key={title}
          title={title}
          entries={entries}
          values={entries.map(get)}
          tags
        />
      ))}
    </>
  );
}

export function EvaluationView({
  entries,
  onEvidence,
}: {
  entries: ViewEntry[];
  onEvidence: (entry: ViewEntry, evidence: Doc) => void;
}) {
  const references = [
    ...new Set(entries.map((e) => e.details.synopsis).filter(Boolean)),
  ];
  const sameVideo = entries.every((e) => sameSource(e.run, entries[0].run));
  return (
    <>
      <div className="section-heading">
        <div>
          <p className="eyebrow">QUALITY & REFERENCE</p>
          <h2>Evaluation</h2>
          <p className="muted">
            Reference synopsis, generated plot and two independent provider
            assessments.
          </p>
        </div>
      </div>
      <ColumnHeadings entries={entries} />
      {sameVideo && references.length <= 1 ? (
        <section
          className="aligned-section reference-section"
          data-section="Synopsis"
        >
          <div className="shared-section-heading">
            <p className="eyebrow">REFERENCE MATERIAL</p>
            <h3>Synopsis</h3>
          </div>
          <div className="shared-reference">
            <TextValue
              value={references[0]}
              empty="No synopsis imported. Include synopsis/<video>_summary.txt with the archive."
            />
          </div>
        </section>
      ) : (
        <AlignedSection
          title="Synopsis"
          eyebrow="REFERENCE MATERIAL"
          description="The imported reference texts differ between these archives."
          entries={entries}
        >
          {(entry) => <TextValue value={entry.details.synopsis} />}
        </AlignedSection>
      )}
      <AlignedSection
        title="Plot summary"
        eyebrow="GENERATED OUTPUT"
        entries={entries}
      >
        {(entry) => (
          <TextValue
            value={entry.details.dialogue.plot_summary}
            empty="No generated plot summary available."
          />
        )}
      </AlignedSection>
      <AssessmentSection
        kind="understanding"
        entries={entries}
        onEvidence={onEvidence}
      />
      <AssessmentSection
        kind="metadata"
        entries={entries}
        onEvidence={onEvidence}
      />
      <ul className="explanation-list">
        <li>
          Assessments come from the provider reports imported with this
          execution.
        </li>
        <li>
          Score differences appear for compatible providers, models, rubrics and
          reference synopses. Legacy reports may have incomplete provenance.
        </li>
      </ul>
    </>
  );
}
function AssessmentSection({
  kind,
  entries,
  onEvidence,
}: {
  kind: EvaluationKind;
  entries: ViewEntry[];
  onEvidence: (entry: ViewEntry, evidence: Doc) => void;
}) {
  const reports = entries.map((e) => assessment(e.run, kind));
  const comparable =
    reports.length > 1 &&
    !sourceMismatch(entries[0].run, entries[1].run) &&
    scoreComparable(reports[0], reports[1]);
  const dimensions = [
    ...new Set(
      reports.flatMap((r) =>
        r.state === "valid" ? Object.keys(r.report?.dimensions || {}) : [],
      ),
    ),
  ];
  const understanding = kind === "understanding";
  return (
    <div className="assessment-group">
      <AlignedSection
        title={understanding ? "Video understanding" : "Metadata evaluation"}
        eyebrow={
          understanding
            ? "SCENE EVIDENCE · INDEPENDENT ASSESSMENT"
            : "RECSYS PROFILE · WEIGHTED ASSESSMENT"
        }
        entries={entries}
      >
        {(_, i) => {
          const { report, state, notices } = reports[i];
          return (
            <div className="evaluation-report">
              {state === "valid" ? (
                <>
                  <div className="evaluation-score-row">
                    <div className="big-score">
                      {report!.overall.toFixed(2)}
                      <span>/ 5</span>
                    </div>
                    {!understanding && typeof report!.usable === "boolean" && (
                      <span
                        className={`badge ${report!.usable ? "green" : "amber"}`}
                      >
                        {report!.usable
                          ? "Usable"
                          : "Below usability threshold"}
                      </span>
                    )}
                  </div>
                  {reports.length > 1 && (
                    <p className="evaluation-delta">
                      {i > 0
                        ? comparable
                          ? `Δ B − A: ${(report!.overall - reports[0].report!.overall).toFixed(2)}`
                          : "Score difference unavailable: assessment methods or inputs differ."
                        : "\u00a0"}
                    </p>
                  )}
                  <TextValue value={report!.summary} />
                </>
              ) : (
                <div
                  className={
                    state === "failed" || state === "stale"
                      ? "evaluation-error"
                      : "evaluation-state"
                  }
                >
                  <strong>{evaluationLabels[state]}</strong>
                  <p>
                    {state === "missing"
                      ? `Import ${understanding ? "video_understanding_score.json" : "score.json"} to read this assessment.`
                      : state === "deferred"
                        ? "The experiment completed metadata extraction and deferred evaluation."
                        : state === "degraded"
                          ? "The pipeline produced a degraded profile; a quality score was not assigned."
                          : (report?.error ? String(report.error) : "") ||
                            (state === "stale"
                              ? "Review the report alongside the original inputs before using its score."
                              : "No valid quality score is available in this report.")}
                  </p>
                </div>
              )}
              {report && (
                <>
                  <p className="evaluation-provider">
                    {report.method?.provider || "Provider unknown"} ·{" "}
                    {report.method?.model || "Model unknown"}
                  </p>
                  <p className="muted">
                    {report.method?.rubric || "Rubric not recorded"}
                    {report.method?.aggregation
                      ? ` · ${String(report.method.aggregation).replaceAll("_", " ")}`
                      : ""}
                  </p>
                  <p className="muted">
                    Reference:{" "}
                    {report.method?.uses_synopsis ? "synopsis" : "not recorded"}
                    {report.method?.uses_pipeline_evidence
                      ? " · scene evidence"
                      : ""}
                  </p>
                  {Number.isFinite(report.scene_count) && (
                    <p className="muted">
                      {report.scene_count}{" "}
                      {report.scene_count === 1 ? "scene" : "scenes"} assessed
                    </p>
                  )}
                </>
              )}
              {!!notices.length && (
                <ul className="explanation-list">
                  {notices.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
          );
        }}
      </AlignedSection>
      {dimensions.map((name) => (
        <AlignedSection
          title={name.replaceAll("_", " ")}
          key={name}
          entries={entries}
        >
          {(_, i) => {
            const report = reports[i];
            const d =
              report.state === "valid"
                ? report.report?.dimensions?.[name]
                : undefined;
            if (!d)
              return <p className="muted">No valid measurement available.</p>;
            const base = reports[0].report?.dimensions?.[name]?.score;
            return (
              <div className="evaluation-dimension">
                <div>
                  <strong>{d.score} / 5</strong>
                  <span>
                    {Number.isFinite(d.weight)
                      ? `Weight ${Math.round(d.weight * 100)}%`
                      : understanding
                        ? "Equal weight"
                        : ""}
                    {i > 0 && comparable && Number.isFinite(base)
                      ? ` · Δ ${(d.score - base).toFixed(2)}`
                      : ""}
                  </span>
                </div>
                <div className="dimension-track">
                  <i style={{ width: `${(d.score / 5) * 100}%` }} />
                </div>
                <TextValue value={d.note} />
              </div>
            );
          }}
        </AlignedSection>
      ))}
      {understanding ? (
        <AlignedSection title="Findings & scene evidence" entries={entries}>
          {(entry) => (
            <Findings
              entry={entry}
              evaluation={assessment(entry.run, kind)}
              onEvidence={onEvidence}
            />
          )}
        </AlignedSection>
      ) : (
        <AlignedSection title="Usability thresholds" entries={entries}>
          {(entry) => (
            <p className="muted">
              Overall ≥ {entry.run.score?.thresholds?.usable_overall_min ?? "—"}{" "}
              · fidelity ≥{" "}
              {entry.run.score?.thresholds?.usable_fidelity_min ?? "—"}
            </p>
          )}
        </AlignedSection>
      )}
    </div>
  );
}
function Findings({
  entry,
  evaluation,
  onEvidence,
}: {
  entry: ViewEntry;
  evaluation: Evaluation;
  onEvidence: (entry: ViewEntry, evidence: Doc) => void;
}) {
  const [filter, setFilter] = useState("all");
  const findings: Doc[] = Array.isArray(evaluation.report?.findings)
    ? evaluation.report.findings.filter((f: Doc) => f && typeof f === "object")
    : [];
  if (!findings.length) return <p className="muted">No findings imported.</p>;
  return (
    <div className="findings">
      <label className="finding-filter">
        Findings{" "}
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All ({findings.length})</option>
          {[
            "supported",
            "partial",
            "contradicted",
            "missing",
            "unverifiable",
          ].map((kind) => (
            <option key={kind} value={kind}>
              {kind} ({findings.filter((f) => f.kind === kind).length})
            </option>
          ))}
        </select>
      </label>
      {findings
        .filter((f) => filter === "all" || f.kind === filter)
        .map((f, i) => (
          <article className="finding" key={i}>
            <span
              className={`badge ${f.kind === "supported" ? "green" : "amber"}`}
            >
              {f.kind || "Unknown"}
            </span>
            <TextValue value={f.claim} />
            {f.synopsis_quote && (
              <blockquote>
                <small>Reference synopsis</small>
                <TextValue value={f.synopsis_quote} />
              </blockquote>
            )}
            {Array.isArray(f.evidence) &&
              f.kind !== "missing" &&
              f.evidence
                .filter((e: Doc) => e && typeof e === "object")
                .map((e: Doc, j: number) => {
                  const window = evidenceWindow(entry.details.windows, e);
                  return (
                    <div className="finding-evidence" key={j}>
                      <TextValue value={e.quote} />
                      <button
                        className="text-button"
                        disabled={!window || evaluation.state !== "valid"}
                        onClick={() => onEvidence(entry, e)}
                      >
                        Scene {e.scene_id} · {clock(seconds(e.start_time))}–
                        {clock(seconds(e.end_time))}
                      </button>
                      {!window && (
                        <p className="muted">
                          The cited scene is unavailable or its boundaries
                          differ.
                        </p>
                      )}
                    </div>
                  );
                })}
            {f.kind === "missing" && (
              <p className="muted">
                Reference event missing from the scene evidence.
              </p>
            )}
          </article>
        ))}
    </div>
  );
}
