import { request as httpRequest } from "node:http";

/** Loopback GET through node:http. Node fetch refuses port 4190 as a bad port. */
export function loopbackHttpGet(url: URL, headers: Record<string, string>, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  if (url.protocol !== "http:") throw new Error("Loopback HTTP requires an http URL.");
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") throw new Error("Loopback HTTP refuses a non-local host.");
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: "127.0.0.1",
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer | string) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          try {
            resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null });
          } catch {
            resolve({ status: res.statusCode ?? 0, body: text });
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("Loopback HTTP timed out."));
    });
    req.on("error", reject);
    req.end();
  });
}
