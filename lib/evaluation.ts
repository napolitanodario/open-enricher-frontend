import type { Doc, Run, SourceFile } from "./data";

export type EvaluationState =
  | "valid"
  | "failed"
  | "missing"
  | "degraded"
  | "unscored"
  | "deferred"
  | "stale";
export type EvaluationKind = "metadata" | "understanding";
export type Evaluation = {
  report: Doc | null;
  state: EvaluationState;
  notices: string[];
};
const understandingDimensions = [
  "event_coverage",
  "factual_fidelity",
  "chronology_and_causality",
  "scene_grounding",
];
export function evaluationState(score: Doc | null): EvaluationState {
  if (!score) return "missing";
  if (score.status === "degraded" || score.profile_kind === "degraded")
    return "degraded";
  if (score.status === "deferred") return "deferred";
  if (score.error || score.status === "failed" || score.parse_errors?.length)
    return "failed";
  if (score.scored === false) return "unscored";
  if (!Number.isFinite(score.overall) || score.overall < 1 || score.overall > 5)
    return "failed";
  if (
    score.dimensions &&
    (typeof score.dimensions !== "object" ||
      Array.isArray(score.dimensions) ||
      Object.values(score.dimensions).some(
        (d: any) =>
          !d || !Number.isFinite(d.score) || d.score < 1 || d.score > 5,
      ))
  )
    return "failed";
  if (
    score.task === "video_understanding" &&
    (!understandingDimensions.every((key) => score.dimensions?.[key]) ||
      !Array.isArray(score.findings) ||
      !score.findings.length ||
      score.findings.some(
        (finding: any) =>
          !finding ||
          ![
            "supported",
            "partial",
            "contradicted",
            "missing",
            "unverifiable",
          ].includes(finding.kind) ||
          typeof finding.claim !== "string" ||
          typeof finding.synopsis_quote !== "string" ||
          !Array.isArray(finding.evidence) ||
          (finding.kind === "missing"
            ? finding.evidence.length !== 0
            : finding.evidence.length === 0) ||
          finding.evidence.some(
            (e: any) =>
              !e ||
              !Number.isInteger(e.scene_id) ||
              e.scene_id < 1 ||
              typeof e.start_time !== "string" ||
              typeof e.end_time !== "string" ||
              typeof e.quote !== "string",
          ),
      ))
  )
    return "failed";
  return "valid";
}
const digests = new WeakMap<File, Promise<string>>();
export async function sha256(file: File): Promise<string> {
  let digest = digests.get(file);
  if (!digest) {
    digest = file.arrayBuffer().then(hashBytes);
    digests.set(file, digest);
  }
  return digest;
}
export async function hashBytes(bytes: ArrayBuffer): Promise<string> {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
export async function checkEvaluation(
  report: Doc | null,
  files: SourceFile[],
  synopsis: SourceFile | undefined,
  blocked: string[],
  deferred = false,
): Promise<Evaluation> {
  const notices: string[] = [];
  let state = evaluationState(report);
  if (!report) return { report, state: deferred ? "deferred" : state, notices };
  for (const [field, source, normalize] of [
    ["timeline_sha256", files.find((s) => s.path.endsWith("_vlm.json")), false],
    ["synopsis_sha256", synopsis, true],
  ] as const) {
    const expected = report[field];
    if (!expected) continue;
    if (!source) {
      notices.push(
        `${field === "timeline_sha256" ? "Timeline" : "Reference synopsis"} unavailable; report provenance cannot be verified.`,
      );
      continue;
    }
    const actual = normalize
      ? await hashBytes(
          new TextEncoder().encode(
            (await source.file.text()).replace(/\r\n?/g, "\n").trim(),
          ).buffer,
        )
      : await sha256(source.file);
    if (
      typeof expected !== "string" ||
      actual !== expected.toLowerCase() ||
      blocked.includes(source.path)
    ) {
      state = "stale";
      notices.push(
        `${field === "timeline_sha256" ? "Timeline" : "Reference synopsis"} differs from the file assessed by this report.`,
      );
    }
  }
  if (!report.timeline_sha256 && !report.synopsis_sha256)
    notices.push(
      "This report has no content fingerprints; its inputs cannot be verified.",
    );
  return { report, state, notices };
}
export function assessment(
  run: Run,
  kind: EvaluationKind = "metadata",
): Evaluation {
  return (
    run.evaluations?.[kind] || {
      report: kind === "metadata" ? run.score : null,
      state: evaluationState(kind === "metadata" ? run.score : null),
      notices: [],
    }
  );
}
export function scoreComparable(a: Evaluation, b: Evaluation): boolean {
  if (a.state !== "valid" || b.state !== "valid") return false;
  for (const [x, y] of [
    [a.report?.method?.provider, b.report?.method?.provider],
    [a.report?.method?.model, b.report?.method?.model],
    [a.report?.method?.rubric, b.report?.method?.rubric],
    [a.report?.method?.aggregation, b.report?.method?.aggregation],
    [a.report?.synopsis_sha256, b.report?.synopsis_sha256],
  ]) {
    if (x && y && x !== y) return false;
  }
  return true;
}
export const evaluationLabels: Record<EvaluationState, string> = {
  valid: "Evaluated",
  failed: "Evaluation failed",
  missing: "Not evaluated",
  degraded: "Degraded profile · unscored",
  unscored: "Report without a score",
  deferred: "Evaluation deferred",
  stale: "Report inputs differ",
};
