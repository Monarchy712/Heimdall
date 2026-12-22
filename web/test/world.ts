import { keccak256, stringToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { A, E, FOREVER, World } from "../../cli/test/world.js";
import { MockChain, NOW } from "./chain.js";
import type { Labels } from "../../cli/lib/labels.js";

/** Accounts of the invented world. Their keys are made from these words, never hold anything, and never leave the test. */
export const person = (name: string) => privateKeyToAccount(keccak256(stringToHex(`heimdall browser test: ${name}`)));
const at = (name: string) => person(name).address.toLowerCase() as `0x${string}`;
export const [TREASURY, HELPER, AUDITOR] = [at("treasury"), at("helper"), at("auditor")];
/** An operator, a delegate, somebody with access to one amount, and normal payments in blocks 1001, 1004 and 1006. */
export const NEVER = 2 ** 48 - 1;
export function company(o: { change?: (path: string, v: any) => unknown; labels?: Labels; later?: (w: World, c: () => MockChain) => void } = {}): MockChain {
  const w = new World()
    .transfer("T", "client", TREASURY, E("p1"))
    .tx((x) => x.operator("T", TREASURY, "bot", NEVER))
    .tx((x) => x.delegate(TREASURY, HELPER, "T", FOREVER))
    .transfer("T", "client", TREASURY, E("p2"))
    .tx((x) => x.allow(TREASURY, "adviser", E("p1")))
    .transfer("T", TREASURY, "supplier", E("p3"));
  const cut = w.block + 1;
  w.block += 2;
  o.later?.(w, () => chain);
  const chain: MockChain = new MockChain(w, cut, o);
  return chain;
}
export { A, E, FOREVER, NOW };
