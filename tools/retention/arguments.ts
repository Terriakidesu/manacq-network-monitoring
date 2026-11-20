export interface RetentionArguments {
  before: Date;
  apply: boolean;
  confirmDatabase: string | null;
  batchSize: number;
}

const cutoffPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function parseRetentionArguments(
  args: string[],
  now = new Date(),
): RetentionArguments {
  const values = new Map<string, string>();
  let apply = false;
  let dryRun = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]!;
    if (argument === "--apply") {
      if (apply) throw new Error("Option --apply may only be supplied once.");
      apply = true;
      continue;
    }
    if (argument === "--dry-run") {
      if (dryRun) throw new Error("Option --dry-run may only be supplied once.");
      dryRun = true;
      continue;
    }
    if (!["--before", "--confirm-database", "--batch-size"].includes(argument)) {
      throw new Error(`Unknown option: ${argument}`);
    }
    if (values.has(argument)) throw new Error(`Option ${argument} may only be supplied once.`);
    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Option ${argument} requires a value.`);
    }
    values.set(argument, value);
    index += 1;
  }

  if (apply && dryRun) throw new Error("Choose either --apply or --dry-run, not both.");
  const beforeValue = values.get("--before");
  if (!beforeValue) throw new Error("A UTC cutoff is required with --before.");
  if (!cutoffPattern.test(beforeValue)) {
    throw new Error("Cutoff must be an exact UTC timestamp such as 2026-01-01T00:00:00.000Z.");
  }
  const before = new Date(beforeValue);
  if (Number.isNaN(before.getTime()) || before.toISOString() !== beforeValue) {
    throw new Error("Cutoff must be a valid UTC timestamp.");
  }
  if (before.getTime() > now.getTime()) {
    throw new Error("Cutoff must not be in the future.");
  }

  const confirmDatabase = values.get("--confirm-database") ?? null;
  if (apply && !confirmDatabase) {
    throw new Error("--apply requires --confirm-database with the exact target database name.");
  }
  if (!apply && confirmDatabase) {
    throw new Error("--confirm-database is only valid with --apply.");
  }

  const batchValue = values.get("--batch-size");
  const batchSize = batchValue === undefined ? 5_000 : Number(batchValue);
  if (
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > 50_000 ||
    (batchValue !== undefined && !/^\d+$/.test(batchValue))
  ) {
    throw new Error("Batch size must be a whole number between 1 and 50000.");
  }

  return { before, apply, confirmDatabase, batchSize };
}
