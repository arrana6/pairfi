import assert from "node:assert/strict";
import test from "node:test";
import { minimumReceived, poolFee } from "./quote-math.js";

test("pool fee and minimum received use integer bps", () => {
  assert.equal(poolFee(1_000_000n, 500), 500n);
  assert.equal(poolFee(2_000_000n, 3000), 6_000n);
  assert.equal(minimumReceived(10_000n, 50), 9_950n);
  assert.equal(minimumReceived(100n, 100), 99n);
});
