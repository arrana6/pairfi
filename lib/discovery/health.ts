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
