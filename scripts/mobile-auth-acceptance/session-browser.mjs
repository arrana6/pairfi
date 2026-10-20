import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const req = createRequire(import.meta.url);
const { chromium } = req(process.env.PAIRFI_PLAYWRIGHT_PATH || "playwright");
const root = resolve(import.meta.dirname, "../../.local/mobile-auth-acceptance");
const origin = "http://127.0.0.1:43991";
const server = createServer((request, response) => {
    const js = request.url === "/session.js";
    response.setHeader("content-type", js ? "application/javascript" : "text/html");
    response.end(readFileSync(resolve(root, "public", js ? "session.js" : "session.html")));
});
await new Promise((done) => server.listen(43991, "127.0.0.1", done));
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--disable-background-networking"] });
const results = [];
try {
    for (const name of ["server-rejection", "expiry", "account-switch", "late-wallet", "logout-failure", "logout-race", "cross-tab-signout", "login-retry", "rapid-account-return"]) {
        const context = await browser.newContext({ serviceWorkers: "block" });
        let status = ["server-rejection", "login-retry"].includes(name) ? 401 : 200;
        let delay = 0;
        let cookieOwner = null;
        const calls = [];
        await context.route("**/*", async (route) => {
            const url = new URL(route.request().url());
            if (url.origin !== origin)
                return route.abort();
            if (url.pathname === "/api/auth/session") {
                const method = route.request().method();
                const id = route.request().headers().authorization?.split(" ")[1];
                calls.push(method);
                if (delay)
                    await new Promise((done) => setTimeout(done, delay));
                if (status === 200)
                    cookieOwner = method === "POST" ? id : null;
                return route.fulfill({ status, json: { authenticated: method === "POST", ownerId: id ? "usr_" + id.repeat(64) : null } }).catch(() => { });
            }
            if (url.pathname === "/api/agents/my")
                return route.fulfill({ json: { ownerId: cookieOwner ? "usr_" + cookieOwner.repeat(64) : null, agents: cookieOwner ? [{ id: cookieOwner, name: `Private ${cookieOwner}`, stateLabel: "Ready", lastRunLabel: "Never", latestResult: "Local fixture", scanSummary: "" }] : [] } });
            if (url.pathname.startsWith("/api/"))
                return route.fulfill({ json: { available: true, suggestions: [] } });
            return route.continue();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(3000);
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        try {
            if (name === "late-wallet")
                await page.addInitScript(() => { localStorage.setItem("pairfi.wallet.signed-out", "signed-out"); });
            await page.clock.install();
            await page.goto(origin + "/session.html");
            await page.waitForFunction(() => window.__session);
            const authenticated = (value) => page.waitForFunction((expected) => window.__session.authenticated === expected, value);
            if (name === "server-rejection") {
                await page.waitForTimeout(150);
                assert.equal(await page.evaluate(() => window.__session.authenticated), false);
                assert.equal(await page.locator("[data-private-a]").count(), 0);
            }
            else if (name === "login-retry") {
                await page.waitForTimeout(100);
                assert.equal(await page.evaluate(() => window.__session.authenticated), false);
                status = 200;
                await page.getByText("Login fixture", { exact: true }).click();
                await authenticated(true);
            }
            else if (name === "late-wallet") {
                await page.evaluate(() => window.__sessionFixture.patch({ authenticated: false, walletReady: false }));
                await page.getByText("Login fixture", { exact: true }).click();
                await page.evaluate(() => window.__sessionFixture.patch({ walletReady: true }));
                await page.waitForFunction(() => window.__session.selectedAddress === "0x" + "1".repeat(40));
            }
            else {
                await authenticated(true);
                if (name === "rapid-account-return") {
                    delay = 200;
                    await page.evaluate(() => window.__sessionFixture.patch({ id: "b" }));
                    await authenticated(false);
                    await page.evaluate(() => window.__sessionFixture.patch({ id: "a" }));
                    assert.equal(await page.evaluate(() => window.__session.authenticated), false);
                    await authenticated(true);
                }
                if (name === "expiry") {
                    status = 401;
                    await page.clock.fastForward(4 * 60000 + 1);
                    await authenticated(false);
                    assert.equal(await page.locator("[data-private-a]").count(), 0);
                }
                if (name === "account-switch") {
                    await page.getByText("Select A", { exact: true }).click();
                    await page.evaluate(() => window.__sessionFixture.patch({ id: "b" }));
                    await page.waitForFunction(() => window.__session.selectedAddress === "0x" + "2".repeat(40));
                    assert.equal(await page.locator("[data-private-a]").count(), 0);
                    await page.getByText("Private b", { exact: true }).waitFor();
                    assert.equal(await page.getByText("Private a", { exact: true }).count(), 0);
                }
                if (name === "logout-failure") {
                    status = 503;
                    await page.evaluate(() => {
                        window.__queries.setQueryData(["private-fixture"], "private");
                        window.__sessionFixture.patch({ rejectDisconnect: true, rejectLogout: true });
                    });
                    await page.getByText("Logout fixture", { exact: true }).click();
                    await authenticated(false);
                    assert.equal(await page.evaluate(() => window.__session.selectedAddress), null);
                    assert.equal(await page.evaluate(() => window.__queries.getQueryData(["private-fixture"])), undefined);
                    assert.equal(await page.evaluate(() => window.__sessionFixture.audit.logouts), 1);
                    await page.waitForFunction(() => !window.__session.busy);
                    assert.equal(await page.evaluate(() => window.__session.signOutIncomplete), true);
                    status = 200;
                    await page.evaluate(() => window.__sessionFixture.patch({ rejectDisconnect: false, rejectLogout: false }));
                    await page.getByText("Logout fixture", { exact: true }).click();
                    await page.waitForFunction(() => !window.__session.signOutIncomplete && !window.__session.busy);
                    assert.equal(cookieOwner, null);
                }
                if (name === "logout-race") {
                    delay = 200;
                    await page.clock.fastForward(4 * 60000 + 1);
                    await page.getByText("Logout fixture", { exact: true }).click();
                    await authenticated(false);
                    await page.waitForTimeout(700);
                    assert.equal(cookieOwner, null, "A delayed refresh restored the server session after logout");
                    assert.equal(calls.at(-1), "DELETE");
                }
                if (name === "cross-tab-signout") {
                    await page.evaluate(() => {
                        localStorage.setItem("pairfi.wallet.signed-out", "signed-out");
                        window.dispatchEvent(new StorageEvent("storage", { key: "pairfi.wallet.signed-out" }));
                    });
                    await authenticated(false);
                    assert.equal(await page.locator("[data-private-a]").count(), 0);
                }
            }
            assert.deepEqual(errors, []);
            results.push({ name, pass: true });
        }
        catch (error) {
            results.push({ name, pass: false, error: error.message, errors, text: await page.locator("body").innerText().catch(() => "") });
        }
        finally {
            console.log(name, results.at(-1).pass ? "PASS" : "FAIL " + results.at(-1).error);
            await context.close();
        }
    }
}
finally {
    await browser.close();
    await new Promise((done) => server.close(done));
    writeFileSync(resolve(root, "evidence/session-results.json"), JSON.stringify(results, null, 2));
}
process.exitCode = results.every((result) => result.pass) ? 0 : 1;
