import { encodeFunctionData, getAddress, keccak256, stringToHex } from "viem";
import { TOKEN_ABI_V1 } from "../lib/abi.js";
import { CHAIN } from "../lib/chains.js";
import type { Rpc } from "../lib/rpc.js";
import type { Call } from "./calls.js";
import type { Addr } from "./events.js";
import { askAll } from "./ask.js";
import { firstAnswer, send, undecided, type Step, type Tools } from "./send.js";

/**
 * Practice mode (P5-F): a visitor gives one harmless permission, sees that Heimdall finds it, and ends it. It is made of
 * the same parts as everything else: the same guards for sending, the same scan, the same fix.
 */
const SENTENCE = "Heimdall practice: nobody has the key of this address";
/** The end of the hash of a sentence, and not of a public key. To use it, somebody would have to find a key that fits. */
export const NOBODY = getAddress(`0x${keccak256(stringToHex(SENTENCE)).slice(-40)}`);
export const PRACTICE_SECONDS = 3_600;

/** The token uses the first ERC-7984 layout, without a limit (docs/VERIFICATION_LEDGER.md). It ends by itself after an hour. */
export const practiceCall = (timestamp: number): Call => ({
  chainId: CHAIN.id,
  to: CHAIN.cUSDCMock,
  data: encodeFunctionData({ abi: TOKEN_ABI_V1, functionName: "setOperator", args: [NOBODY, timestamp + PRACTICE_SECONDS] }),
  text: `Let ${NOBODY} move your cUSDCMock for one hour. Nobody has the key of that address.`,
});

/** A plain reason not to send it, or null. */
export async function refusePractice(rpc: Rpc, holder: Addr): Promise<string | null> {
  return (await rpc.balance!(holder)) === 0n ? "This wallet has no test BNB, and sending needs a little. The faucet gives it out for free." : null;
}
export async function sendPractice(holder: Addr, t: Tools, on: (s: Step) => void): Promise<Step> {
  let now: number;
  try {
    now = await firstAnswer(t.read, async (rpc) => Number((await rpc.getBlockHeader(await rpc.blockNumber("latest"))).timestamp));
  } catch {
    const s: Step = { step: "refused", because: "other", why: "No provider answered, so nothing was sent." };
    on(s);
    return s;
  }
  return afterPractice(await send(practiceCall(now), holder, t, (rpc) => refusePractice(rpc, holder), { finding: null, ask: null }, undecided(on)), holder, t, on);
}
/** If the wallet replaced the transaction, only the chain can say whether the permission was given. */
export async function afterPractice(s: Step, holder: Addr, t: Pick<Tools, "read">, on: (s: Step) => void): Promise<Step> {
  if (s.step !== "replaced") return s;
  const given = await firstAnswer(t.read, async (rpc) => {
    const block = Number(await rpc.blockNumber("latest"));
    const { timestamp } = await rpc.getBlockHeader(BigInt(block));
    const [active] = await askAll(rpc, [{ type: "operator", token: CHAIN.cUSDCMock.toLowerCase() as Addr, holder, operator: NOBODY.toLowerCase() as Addr, layout: 1 }], block, Number(timestamp));
    if (active === null || active === undefined) throw new Error("the contract did not answer");
    return active;
  }).catch(() => null);
  if (given === false) return on(s), s;
  const now: Step = { step: "unclear", tx: s.tx, block: null, why: given ? "Another transaction with the same number took its place, and the permission is given: you probably sped it up in your wallet. Your overview lists it under \"Can move\"." : "Another transaction with the same number took its place, and no provider could tell us whether the permission was given. Your overview shows it." };
  on(now);
  return now;
}
