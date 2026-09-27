/**
 * Token social / website URL policy.
 * Untrusted creator input: https only, platform host allowlists, no HTML.
 */
import assert from "node:assert/strict";
import {
  descriptionText,
  optionalLinkError,
  persistTokenLinks,
  sanitizeDiscord,
  sanitizeGithub,
  sanitizeLogoUrl,
  sanitizeTelegram,
  sanitizeWebsite,
  sanitizeX,
  visibleTokenLinks,
} from "@/lib/token-links";

function reject(label: string, actual: string | null) {
  assert.equal(actual, null, `${label} should be rejected, got ${actual}`);
}

function testNoSocials() {
  const links = visibleTokenLinks({});
  assert.equal(links.length, 0);
  assert.equal(visibleTokenLinks({ website: "", x: null, telegram: "   ", discord: undefined, github: null }).length, 0);
}

function testWebsiteOnly() {
  const links = visibleTokenLinks({ website: "https://pairfi.example", x: "not-a-url" });
  assert.equal(links.length, 1);
  assert.equal(links[0]?.kind, "website");
  assert.equal(links[0]?.href, "https://pairfi.example/");
}

function testAllSupportedSocials() {
  const links = visibleTokenLinks({
    website: "https://pairfi.example/app",
    x: "https://x.com/pairfi",
    telegram: "https://t.me/pairfi",
    discord: "https://discord.gg/pairfi",
    github: "https://github.com/pairfi",
  });
  assert.deepEqual(
    links.map((l) => l.kind),
    ["website", "x", "telegram", "discord", "github"],
  );
}

function testMalformedHidden() {
  reject("spaces", sanitizeWebsite("https://exa mple.com"));
  reject("no scheme", sanitizeWebsite("example.com"));
  reject("empty", sanitizeWebsite(""));
  assert.equal(visibleTokenLinks({ website: "not a url", x: "ftp://x.com/a" }).length, 0);
}

function testJavascriptRejected() {
  reject("js website", sanitizeWebsite("javascript:alert(1)"));
  reject("js x", sanitizeX("javascript:alert(1)"));
  reject("js telegram", sanitizeTelegram("javascript:alert(1)"));
  reject("js github", sanitizeGithub("javascript:alert(1)"));
  reject("js discord", sanitizeDiscord("javascript:alert(1)"));
}

function testDataRejected() {
  reject("data html", sanitizeWebsite("data:text/html,<script>alert(1)</script>"));
  reject("data image as website", sanitizeWebsite("data:image/png;base64,aaaa"));
}

function testHttpRejected() {
  reject("http website", sanitizeWebsite("http://example.com"));
  reject("http x", sanitizeX("http://x.com/pairfi"));
  reject("http telegram", sanitizeTelegram("http://t.me/pairfi"));
  reject("http github", sanitizeGithub("http://github.com/pairfi"));
  assert.ok(optionalLinkError("website", "http://example.com"));
}

function testValidHttpsWebsite() {
  assert.equal(sanitizeWebsite("https://docs.pairfi.example/path"), "https://docs.pairfi.example/path");
  assert.equal(optionalLinkError("website", "https://docs.pairfi.example"), null);
}

function testValidX() {
  assert.ok(sanitizeX("https://x.com/pairfi")?.includes("x.com/pairfi"));
  assert.ok(sanitizeX("https://twitter.com/pairfi")?.includes("twitter.com/pairfi"));
  reject("x on other host", sanitizeX("https://evil.com/x.com/pairfi"));
  reject("x homepage", sanitizeX("https://x.com"));
}

function testValidTelegram() {
  assert.ok(sanitizeTelegram("https://t.me/pairfi")?.includes("t.me/pairfi"));
  reject("telegram other host", sanitizeTelegram("https://example.com/t.me/pairfi"));
}

function testValidGithub() {
  assert.ok(sanitizeGithub("https://github.com/pairfi/app")?.includes("github.com/pairfi/app"));
  reject("gist subdomain", sanitizeGithub("https://gist.github.com/pairfi"));
  reject("github homepage", sanitizeGithub("https://github.com"));
}

function testValidDiscord() {
  assert.ok(sanitizeDiscord("https://discord.gg/abc123"));
  assert.ok(sanitizeDiscord("https://discord.com/invite/abc123"));
  reject("discord login", sanitizeDiscord("https://discord.com/login"));
  reject("discord channels", sanitizeDiscord("https://discord.com/channels/1/2"));
}

function testDescriptionAsText() {
  const html = "<script>alert(1)</script>Hello";
  const text = descriptionText(html);
  assert.equal(text, html);
  assert.match(text, /<script>/);
  assert.equal(descriptionText("   "), "No project description provided.");
  assert.equal(descriptionText(null), "No project description provided.");
}

function testExistingTokenWithoutMetadata() {
  const stored = persistTokenLinks({ website: null, x: null, telegram: null, discord: null, github: null });
  assert.deepEqual(stored, { website: null, x: null, telegram: null, discord: null, github: null });
  assert.equal(visibleTokenLinks(stored).length, 0);
  assert.equal(descriptionText(undefined), "No project description provided.");
}

function testLogoPolicy() {
  assert.ok(sanitizeLogoUrl("https://cdn.example.com/logo.png"));
  assert.ok(sanitizeLogoUrl("data:image/png;base64,iVBORw0KGgo="));
  reject("js logo", sanitizeLogoUrl("javascript:alert(1)"));
  reject("http logo", sanitizeLogoUrl("http://cdn.example.com/logo.png"));
}

testNoSocials();
testWebsiteOnly();
testAllSupportedSocials();
testMalformedHidden();
testJavascriptRejected();
testDataRejected();
testHttpRejected();
testValidHttpsWebsite();
testValidX();
testValidTelegram();
testValidGithub();
testValidDiscord();
testDescriptionAsText();
testExistingTokenWithoutMetadata();
testLogoPolicy();
console.log("validate-token-links: PASS");
