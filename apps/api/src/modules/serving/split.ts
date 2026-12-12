/**
 * Even A/B split (ABT-02, plan 13 D6, D14). A person's variant is a hash of the experiment, its
 * epoch and the frequency-cap person key (itself a hash, never stored), so the same person keeps
 * the same variant on every request of an epoch, and the people split evenly between variants.
 * Pure: no I/O.
 */
import { createHash } from 'node:crypto';

/** Index 0…n−1 of the variant for this person. */
export function variantIndex(
  experimentId: string,
  epoch: number,
  person: string,
  variants: number,
): number {
  if (variants <= 1) return 0;
  const digest = createHash('sha256')
    .update(`${experimentId}:${epoch.toString()}:${person}`)
    .digest();
  // 32 bits modulo 2 or 3: the bias is below one in a billion.
  return digest.readUInt32BE(0) % variants;
}

/** The ad id this person sees, among the servable variants (label order). */
export function variantFor(
  experiment: { id: string; epoch: number; adIds: readonly string[] },
  person: string,
): string | null {
  if (experiment.adIds.length === 0) return null;
  return (
    experiment.adIds[
      variantIndex(experiment.id, experiment.epoch, person, experiment.adIds.length)
    ] ?? null
  );
}
