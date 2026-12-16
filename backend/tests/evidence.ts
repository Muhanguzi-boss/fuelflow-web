import fs from 'node:fs';
import path from 'node:path';

/** Writes measured values (timings, counts) to $EVIDENCE_DIR/<name>.json so the report can quote real figures. No-op when unset. */
export function saveEvidence(name: string, data: unknown) {
  const dir = process.env.EVIDENCE_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(data, null, 2));
}

export const percentile = (values: number[], p: number) => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
