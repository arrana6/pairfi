#!/usr/bin/env node
/**
 * Next.js 16 blocks /_next assets when the Cloud Agent preview iframe
 * sends Origin/Referer from cursor.com (403 Unauthorized). A local proxy
 * on the public ports strips those headers and dual-binds IPv4+IPv6 so
 * the preview tunnel can attach.
 */
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const PUBLIC_PORTS = [4173, 43127];
const UPSTREAM_HOST = "127.0.0.1";
const UPSTREAM_PORT = 4174;

const require = createRequire(import.meta.url);
const nextBin = require.resolve("next/dist/bin/next");

function hopHeaders(src) {
  const headers = { ...src, host: `${UPSTREAM_HOST}:${UPSTREAM_PORT}` };
  delete headers.origin;
  delete headers.referer;
  delete headers["sec-fetch-site"];
  delete headers["sec-fetch-mode"];
  delete headers["sec-fetch-dest"];
  delete headers["sec-fetch-user"];
  return headers;
}

function proxyRequest(req, res) {
  const p = http.request(
    {
      hostname: UPSTREAM_HOST,
      port: UPSTREAM_PORT,
      path: req.url,
      method: req.method,
      headers: hopHeaders(req.headers),
    },
    (upstream) => {
      res.writeHead(upstream.statusCode ?? 502, upstream.headers);
      upstream.pipe(res);
    },
  );
  p.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
    res.end("PairFi preview proxy: waiting for Next.js on 127.0.0.1:4174\n");
  });
  req.pipe(p);
}

function proxyUpgrade(req, socket, head) {
  const upstream = net.connect(UPSTREAM_PORT, UPSTREAM_HOST, () => {
    const headers = hopHeaders(req.headers);
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined) continue;
      lines.push(`${key}: ${Array.isArray(value) ? value.join(", ") : value}`);
    }
    lines.push("", "");
    upstream.write(lines.join("\r\n"));
    if (head?.length) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
}

function listen(port, host) {
  const server = http.createServer(proxyRequest);
  server.on("upgrade", proxyUpgrade);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    const opts = { port, host };
    if (host === "::") opts.ipv6Only = true;
    server.listen(opts, () => {
      console.log(`preview proxy http://${host === "::" ? "[::]" : host}:${port} → ${UPSTREAM_HOST}:${UPSTREAM_PORT}`);
      resolve(server);
    });
  });
}

async function main() {
  for (const port of PUBLIC_PORTS) {
    await listen(port, "0.0.0.0");
    try {
      await listen(port, "::");
    } catch (err) {
      if (err && (err.code === "EADDRINUSE" || err.code === "EAFNOSUPPORT")) {
        // IPv4 dual-stack already owns the port, or IPv6 is unavailable.
      } else {
        throw err;
      }
    }
  }

  const child = spawn(process.execPath, [nextBin, "dev", "-H", UPSTREAM_HOST, "-p", String(UPSTREAM_PORT)], {
    stdio: "inherit",
    env: process.env,
  });
  child.on("exit", (code, signal) => {
    console.error(`next dev exited code=${code} signal=${signal}`);
    process.exit(code ?? 1);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
