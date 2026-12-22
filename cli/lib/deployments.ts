import { existsSync, readFileSync } from "node:fs";
import { writeJson } from "./files.js";
import type { Hex } from "./rpc.js";

/** Our own contracts on chain 97. `codeHash` is the keccak256 of the runtime code, so a look-alike can be told apart. */
export interface Deployment {
  address: Hex;
  block: number;
  tx: Hex;
  codeHash: Hex;
}
export const DEPLOYMENTS_FILE = "data/deployments.json";
export const deployments = (): Record<string, Deployment> => (existsSync(DEPLOYMENTS_FILE) ? (JSON.parse(readFileSync(DEPLOYMENTS_FILE, "utf8")) as Record<string, Deployment>) : {});
export function saveDeployment(name: string, d: Deployment): void {
  writeJson(DEPLOYMENTS_FILE, { ...deployments(), [name]: { address: d.address, block: d.block, tx: d.tx, codeHash: d.codeHash } });
}
