/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS is required for the Node preload and build tools. */
const path = require("node:path");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const root = path.resolve(__dirname, "../..");
const req = createRequire(path.join(root, "package.json"));
const esbuild = createRequire(req.resolve("tsx"))("esbuild");
const mocks = new Set(["@privy-io/react-auth", "@privy-io/wagmi", "wagmi", "wagmi/actions", "next/navigation", "@/lib/chain/config", "@/lib/wallet/chains"]);
esbuild.build({
    entryPoints: [path.join(__dirname, "session-client.tsx")],
    outfile: path.join(root, ".local/mobile-auth-acceptance/public/session.js"),
    bundle: true, platform: "browser", format: "iife", jsx: "automatic",
    tsconfig: path.join(root, "tsconfig.json"),
    define: { "process.env": "{}", "process.env.NODE_ENV": '"development"', "process.env.NEXT_PUBLIC_PRIVY_APP_ID": '"fixture"', "process.env.NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK": '"true"' },
    plugins: [{
            name: "session-sdk-boundary",
            setup(build) {
                if (process.env.PAIRFI_ACCEPTANCE_BASELINE === "1")
                    build.onLoad({ filter: /(?:privy-providers|personal-access|terminal-agents|session|logout)\.tsx?$/ }, (args) => {
                        if (!args.path.startsWith(root + "/components/") && !args.path.startsWith(root + "/lib/"))
                            return;
                        const contents = require("node:child_process").execFileSync("git", ["show", "e182b98:" + path.relative(root, args.path)], { cwd: root, encoding: "utf8" });
                        return { contents, loader: args.path.endsWith("tsx") ? "tsx" : "ts", resolveDir: path.dirname(args.path) };
                    });
                build.onResolve({ filter: /.*/ }, (args) => mocks.has(args.path) ? { path: path.join(__dirname, "session-mocks.tsx") } : undefined);
                build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "fixture" }));
                build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: 'export default function Link({children,...props}) { return <a {...props}>{children}</a> }', loader: "jsx", resolveDir: root }));
            },
        }],
}).then(() => {
    fs.writeFileSync(path.join(root, ".local/mobile-auth-acceptance/public/session.html"), '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script src="/session.js"></script></html>');
}).catch((error) => { console.error(error); process.exitCode = 1; });
