export interface LoadTestArguments {
  devices: number;
  checksPerDevice: number;
  historyDays: number;
  samplesPerDay: number;
  concurrency: number;
  iterations: number;
}

const limits = {
  devices: 10_000,
  checksPerDevice: 100,
  historyDays: 366,
  samplesPerDay: 1_440,
  concurrency: 64,
  iterations: 1_000,
  totalSamples: 2_000_000,
} as const;

const names = Object.keys(limits).filter((name) => name !== "totalSamples");

export function parseLoadTestArguments(args: string[]): LoadTestArguments {
  const values = new Map<string, number>();
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index]!;
    if (!option.startsWith("--")) throw new Error(`Unexpected argument: ${option}`);
    const name = option.slice(2).replace(/-([a-z])/g, (_match, letter: string) =>
      letter.toUpperCase(),
    );
    if (!names.includes(name)) throw new Error(`Unknown option: ${option}`);
    if (values.has(name)) throw new Error(`Option ${option} may only be supplied once.`);
    const value = args[index + 1];
    if (!value || value.startsWith("--") || !/^\d+$/.test(value)) {
      throw new Error(`Option ${option} requires a whole-number value.`);
    }
    values.set(name, Number(value));
    index += 1;
  }

  for (const name of names) {
    if (!values.has(name)) throw new Error(`Option --${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)} is required.`);
  }

  const options = {
    devices: values.get("devices")!,
    checksPerDevice: values.get("checksPerDevice")!,
    historyDays: values.get("historyDays")!,
    samplesPerDay: values.get("samplesPerDay")!,
    concurrency: values.get("concurrency")!,
    iterations: values.get("iterations")!,
  };
  for (const [name, value] of Object.entries(options)) {
    if (value < 1 || value > limits[name as keyof typeof limits]) {
      throw new Error(
        `Option --${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)} must be between 1 and ${limits[name as keyof typeof limits]}.`,
      );
    }
  }

  const totalSamples =
    options.devices *
    options.checksPerDevice *
    options.historyDays *
    options.samplesPerDay;
  if (!Number.isSafeInteger(totalSamples) || totalSamples > limits.totalSamples) {
    throw new Error(`The requested fixture exceeds ${limits.totalSamples} observations.`);
  }
  return options;
}
