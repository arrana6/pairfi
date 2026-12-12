/** Second process. Reads durable hashes from the disposable database only. */
import { Client } from "pg";

async function main() {
  const url = new URL(process.env.DISCOVERY_CANONICAL_TEST_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.port === "5432" || url.pathname !== "/dexomo_canonical_test") {
    console.error("refusing a database that is not the disposable canonical test");
    process.exit(2);
  }
  const client = new Client({ connectionString: url.toString() });
  client.on("error", () => undefined);
  await client.connect();
  const identity = await client.query("SELECT current_database() AS name, inet_server_port() AS port");
  if (identity.rows[0]?.name !== "dexomo_canonical_test" || Number(identity.rows[0]?.port) === 5432) {
    console.error("refusing identity");
    process.exit(2);
  }
  const tip = await client.query(
    `SELECT number::text, hash FROM "CanonicalBlock" WHERE projector = 'discovery:4663:uniswap-v2' ORDER BY number DESC LIMIT 1`,
  );
  console.log(`${tip.rows[0]?.number ?? ""} ${tip.rows[0]?.hash ?? ""}`);
  await client.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
