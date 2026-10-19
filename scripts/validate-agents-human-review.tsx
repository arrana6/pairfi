/**
 * Agents human review journey acceptance (A01–A32 of PAIRFI_AGENTS_REVIEW_JOURNEY_SPEC.md §10).
 * Deterministic local fixtures only: identities, clock, chain facts, auth, gate, wallet driver and
 * fault injection. Any network call fails the run. A case passes only when all of its assertions pass.
 */
import { casesA } from "./agents-human-review/cases-a";
import { casesB } from "./agents-human-review/cases-b";
import { casesUi } from "./agents-human-review/cases-ui";

globalThis.fetch = async () => {
  throw new Error("remote contact attempted");
};

async function main() {
  const all = [...casesA, ...casesB, ...casesUi];
  const results: { id: string; title: string; pass: boolean; error?: string }[] = [];
  for (const [id, title, fn] of all) {
    try {
      await fn();
      results.push({ id, title, pass: true });
    } catch (err) {
      results.push({ id, title, pass: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
  const expected = Array.from({ length: 32 }, (_, i) => `A${String(i + 1).padStart(2, "0")}`);
  for (const id of expected) if (!results.some((r) => r.id === id)) results.push({ id, title: "missing case", pass: false, error: "No test implemented." });
  results.sort((a, b) => a.id.localeCompare(b.id));
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.id} ${r.title}${r.error ? `\n     ${r.error.split("\n")[0]}` : ""}`);
  const passed = results.filter((r) => r.pass).length;
  console.log(`ACCEPTANCE CASES: ${passed}/32`);
  if (passed !== 32) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
