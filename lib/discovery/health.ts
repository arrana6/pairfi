/** Compare worker catch-up to chain production. Backlog shrinks only when worker > chain. */
export function catchUpHealth(input: {
  workerBlocks: number | bigint;
  chainBlocks: number | bigint;
  elapsedMs: number;
}): {
  hours: number;
  workerBlocksPerHour: number;
  chainBlocksPerHour: number;
  backlogShrinking: boolean;
} {
  const hours = Math.max(input.elapsedMs, 1) / 3_600_000;
  const worker = Number(input.workerBlocks);
  const chain = Number(input.chainBlocks);
  const workerBlocksPerHour = worker / hours;
  const chainBlocksPerHour = chain / hours;
  return {
    hours,
    workerBlocksPerHour,
    chainBlocksPerHour,
    backlogShrinking: workerBlocksPerHour > chainBlocksPerHour,
  };
}

/** Hours for the worker to reach head at the current net rate. Null if not shrinking. */
export function hoursToCatchHead(input: {
  backlog: number | bigint;
  workerBlocksPerHour: number;
  chainBlocksPerHour: number;
}): number | null {
  const net = input.workerBlocksPerHour - input.chainBlocksPerHour;
  if (!(net > 0)) return null;
  return Number(input.backlog) / net;
}
