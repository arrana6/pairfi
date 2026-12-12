import { Client } from "pg";
import { loadContractState } from "../lib/discovery/contract-pg";

async function main() {
  const url = process.env.DISCOVERY_CONTRACT_TEST_URL;
  if (!url) throw new Error("missing disposable database url");
  const client = new Client({ connectionString: url });
  await client.connect();
  const state = await loadContractState(client);
  console.log(`${state.cursor.tipHash ?? ""} ${state.cursor.completeness} ${state.contracts.length}`);
  await client.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
