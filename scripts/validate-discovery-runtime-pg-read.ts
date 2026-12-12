import { Client } from "pg";
import { readContractCoverage, readDiscoveredContract, readLastSwapBlock } from "../lib/discovery/read-api";

async function main() {
  const url = process.env.DISCOVERY_CONTRACT_TEST_URL;
  if (!url) throw new Error("missing disposable database url");
  const client = new Client({ connectionString: url });
  await client.connect();
  const coverage = await readContractCoverage(client);
  const swap = await readLastSwapBlock(client);
  const contract = await readDiscoveredContract(client, "0x1111111111111111111111111111111111111111");
  const checkpoint = await client.query(`SELECT "lastBlock"::text FROM "DiscoveryIndexerState" WHERE id = '4663:uniswap-v2'`);
  const canonical = await client.query(`SELECT max("number")::text AS tip FROM "CanonicalBlock" WHERE "chainId" = 4663`);
  console.log(`${checkpoint.rows[0].lastBlock} ${swap} ${coverage.coverage} ${coverage.exhaustiveBlock} ${coverage.receiptBlock} ${canonical.rows[0].tip} ${contract.contract?.classification ?? "none"}`);
  await client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
