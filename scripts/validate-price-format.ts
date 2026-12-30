/**
 * Shared DEXOMO price formatter — no scientific notation in ordinary UI.
 * Covers USD and quote-asset display used by pair detail, charts, and markets.
 */
import assert from "node:assert/strict";
import { containsScientific, formatDecimalString, formatGraduationPct, formatQuotePrice, formatUsd, formatUsdPrice } from "@/lib/format";

function refuteSci(label: string, value: string) {
  assert.equal(containsScientific(value), false, `${label} leaked scientific notation: ${value}`);
  assert.doesNotMatch(value, /e[+-]/i, `${label} leaked scientific notation: ${value}`);
}

function testUsdPolicy() {
  assert.equal(formatUsdPrice(24), "$24.00");
  assert.equal(formatUsdPrice("24"), "$24.00");
  assert.equal(formatUsdPrice(0.24), "$0.24");
  assert.equal(formatUsdPrice("0.24"), "$0.24");
  assert.equal(formatUsdPrice(0.0024), "$0.0024");
  assert.equal(formatUsdPrice("0.0024"), "$0.0024");
  assert.equal(formatUsdPrice(0.00002401), "$0.00002401");
  assert.equal(formatUsdPrice("0.00002401"), "$0.00002401");
  assert.equal(formatUsdPrice("0.000024"), "$0.00002400");
  assert.equal(formatUsdPrice("0.000024000000000000000012288"), "$0.00002400");
  assert.equal(formatUsdPrice(0.0000003578), "$0.0000003578");
  assert.equal(formatUsdPrice("0.0000003578"), "$0.0000003578");
  refuteSci("usd 0.00002401", formatUsdPrice(0.00002401));
  refuteSci("usd 0.0000003578", formatUsdPrice("0.0000003578"));
}

function testQuotePolicy() {
  assert.equal(formatQuotePrice(1), "1");
  assert.equal(formatQuotePrice(0.1), "0.1");
  assert.equal(formatQuotePrice(0.005), "0.005");
  assert.equal(formatQuotePrice("0.00001245"), "0.00001245");
  assert.equal(formatQuotePrice("0.000000007504"), "0.000000007504");
  assert.equal(formatQuotePrice(0.000000007504), "0.000000007504");
  assert.equal(formatQuotePrice("0.000000007504", "WETH"), "0.000000007504 WETH");
  assert.equal(formatQuotePrice("0.000000007503", "WETH"), "0.000000007503 WETH");
  refuteSci("quote 0.000000007504", formatQuotePrice("0.000000007504"));
  refuteSci("quote number", formatQuotePrice(7.504e-9));
}

function testTinyNonzeroNotZero() {
  const usd = formatUsdPrice("0.00000000012");
  const quote = formatQuotePrice("0.00000000012");
  assert.notEqual(usd, "$0.00");
  assert.notEqual(quote, "0");
  assert.notEqual(quote, "0.00");
  refuteSci("tiny usd", usd);
  refuteSci("tiny quote", quote);
  const floor = formatUsdPrice("0.0000000000004");
  assert.equal(floor.startsWith("$<") || floor.includes("0.000000000000"), true);
  refuteSci("threshold usd", floor);
}

function testCompactStillForLarge() {
  assert.equal(formatUsd(24000), "$24.0K");
  assert.match(formatUsd(2_400_000), /\$2\.40M/);
  refuteSci("compact k", formatUsd(24000));
}

function testDecimalStringTiny() {
  const s = formatDecimalString("0.000000007504", 4);
  assert.notEqual(s, "0");
  assert.notEqual(s, "0.00");
  refuteSci("decimal string tiny", s);
  assert.match(s, /7504/);
}

function testDefaultFormatUsdTiny() {
  assert.equal(formatUsd("0.00002401"), "$0.00002401");
  refuteSci("formatUsd tiny", formatUsd("2.401e-5"));
}

function testGraduationPctPrecision() {
  assert.equal(formatGraduationPct(0), "0%");
  assert.equal(formatGraduationPct(1.28e-19), "0%");
  assert.equal(formatGraduationPct(0.000047), "0.0047%");
  assert.equal(formatGraduationPct(0.0002), "0.02%");
  assert.equal(formatGraduationPct(0.025), "2.5%");
  assert.equal(formatGraduationPct(1), "100%");
  refuteSci("graduation tiny", formatGraduationPct(0.000047));
}

testUsdPolicy();
testQuotePolicy();
testTinyNonzeroNotZero();
testCompactStillForLarge();
testDecimalStringTiny();
testDefaultFormatUsdTiny();
testGraduationPctPrecision();
console.log("validate-price-format: PASS");
