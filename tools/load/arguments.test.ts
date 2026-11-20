import { describe, expect, test } from "bun:test";
import { parseLoadTestArguments } from "./arguments";

const validArguments = [
  "--devices", "4",
  "--checks-per-device", "2",
  "--history-days", "30",
  "--samples-per-day", "12",
  "--concurrency", "4",
  "--iterations", "20",
];

describe("load-test arguments", () => {
  test("requires an explicit bounded workload", () => {
    expect(parseLoadTestArguments(validArguments)).toEqual({
      devices: 4,
      checksPerDevice: 2,
      historyDays: 30,
      samplesPerDay: 12,
      concurrency: 4,
      iterations: 20,
    });
    expect(() => parseLoadTestArguments([])).toThrow("required");
  });

  test("rejects unknown, malformed and unsafe fixture sizes", () => {
    for (const args of [
      [...validArguments, "--unexpected", "1"],
      ["--devices", "-1"],
      validArguments.map((value) => value).slice(0, 2).concat(["--devices", "3"]),
      [
        "--devices", "10000",
        "--checks-per-device", "100",
        "--history-days", "366",
        "--samples-per-day", "1440",
        "--concurrency", "64",
        "--iterations", "10",
      ],
    ]) {
      expect(() => parseLoadTestArguments(args)).toThrow();
    }
  });
});
