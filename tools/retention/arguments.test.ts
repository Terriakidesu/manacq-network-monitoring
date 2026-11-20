import { describe, expect, test } from "bun:test";
import { parseRetentionArguments } from "./arguments";

const now = new Date("2026-11-20T08:00:00.000Z");
const cutoff = "2026-11-01T00:00:00.000Z";

describe("observation retention arguments", () => {
  test("defaults to a preview with a bounded batch size", () => {
    expect(parseRetentionArguments(["--before", cutoff], now)).toEqual({
      before: new Date(cutoff),
      apply: false,
      confirmDatabase: null,
      batchSize: 5_000,
    });
  });

  test("requires explicit apply intent and target database confirmation", () => {
    expect(parseRetentionArguments([
      "--before", cutoff,
      "--apply",
      "--confirm-database", "monitoring_test",
      "--batch-size", "25",
    ], now)).toEqual({
      before: new Date(cutoff),
      apply: true,
      confirmDatabase: "monitoring_test",
      batchSize: 25,
    });
    expect(() =>
      parseRetentionArguments(["--before", cutoff, "--apply"], now),
    ).toThrow("--confirm-database");
  });

  test("rejects ambiguous, invalid, future and unconfirmed inputs", () => {
    for (const args of [
      [],
      ["--before", "2026-02-30T00:00:00.000Z"],
      ["--before", "2026-11-21T00:00:00.000Z"],
      ["--before", cutoff, "--confirm-database", "monitoring_test"],
      ["--before", cutoff, "--apply", "--dry-run", "--confirm-database", "monitoring_test"],
      ["--before", cutoff, "--batch-size", "0"],
      ["--before", cutoff, "--batch-size", "50001"],
      ["--before", cutoff, "--unexpected"],
    ]) {
      expect(() => parseRetentionArguments(args, now)).toThrow();
    }
  });
});
