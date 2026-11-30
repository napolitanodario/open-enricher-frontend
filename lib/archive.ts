import type { Doc, SourceFile } from "./data";
import { sha256 } from "./evaluation";

export async function auditArtifacts(
  files: SourceFile[],
  result: Doc,
  manifest: Doc,
  warnings: string[],
): Promise<string[]> {
  const blocked = new Set<string>();
  const hashes =
    result.artifact_sha256 &&
    typeof result.artifact_sha256 === "object" &&
    !Array.isArray(result.artifact_sha256)
      ? result.artifact_sha256
      : {};
  const declared = Array.isArray(result.archived_files)
    ? result.archived_files.filter((name: unknown) => typeof name === "string")
    : undefined;
  const artifacts: Doc[] | undefined = Array.isArray(manifest.artifacts)
    ? manifest.artifacts.filter((a: Doc) => a && typeof a.name === "string")
    : undefined;
  const names = new Set<string>([
    ...Object.keys(hashes),
    ...(declared || []),
    ...(artifacts || []).map((a) => a.name),
  ]);
  const primary =
    /_(audio|audio_language|dialogue|vlm|vlm_frames|llm|.*_timings)\.json$|\/timings\.json$/;
  for (const name of names) {
    const sources = files.filter((f) => f.path.split("/").pop() === name);
    if (sources.length !== 1) {
      warnings.push(
        `Artifact integrity: ${name} is ${sources.length ? "ambiguous" : "missing"}.`,
      );
      for (const s of sources) blocked.add(s.path);
      continue;
    }
    const source = sources[0];
    const entry = artifacts?.find((a) => a.name === name);
    const expected = [hashes[name], entry?.sha256].filter(
      (value) => value !== undefined,
    );
    if (expected.length) {
      const digest = await sha256(source.file);
      if (
        expected.some(
          (v) => typeof v !== "string" || v.toLowerCase() !== digest,
        ) ||
        (entry?.bytes !== undefined && entry.bytes !== source.file.size)
      ) {
        blocked.add(source.path);
        warnings.push(
          `Artifact integrity: ${name} does not match its recorded checksum or size. Its data is excluded from the views; the original file remains available.`,
        );
      }
    }
  }
  for (const source of files) {
    const name = source.path.split("/").pop()!;
    if (
      primary.test(source.path) &&
      ((declared && !declared.includes(name)) ||
        (artifacts &&
          name !== "timings.json" &&
          !artifacts.some((a) => a.name === name)))
    ) {
      blocked.add(source.path);
      warnings.push(
        `Artifact integrity: ${name} is absent from the accepted artifact list. Its data is excluded from the views.`,
      );
    }
  }
  for (const key of ["source_fingerprint", "settings_hash"]) {
    if (result[key] && manifest[key] && result[key] !== manifest[key]) {
      warnings.push(
        `Archive provenance: result.json and the attempt manifest disagree on ${key}. Attempt artifacts are excluded from the views.`,
      );
      for (const source of files)
        if (primary.test(source.path)) blocked.add(source.path);
    }
  }
  return [...blocked];
}
