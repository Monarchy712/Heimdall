import { printable } from "../lib/errors.js";

/**
 * Why an amount was not decrypted, and above all WHO refused (P5-E2). There are two independent gates: Zama's SDK reads the
 * access list (ACL) on the chain before it asks, and the relayer has the network check the same list again. A busy or
 * broken service is never called a refusal.
 */
export interface NotRead {
  by: "the SDK's check of the access list" | "Zama's relayer" | "your wallet" | null;
  title: string;
  text: string;
}
interface Thrown {
  name?: unknown;
  message?: unknown;
  statusCode?: unknown;
  cause?: unknown;
}
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function notRead(e: unknown): NotRead {
  const chain: Thrown[] = [];
  for (let x = e as Thrown | undefined; x && typeof x === "object" && chain.length < 8; x = x.cause as Thrown | undefined) chain.push(x);
  if (!chain.length) chain.push({ message: String(e) });
  const is = (...names: string[]) => chain.some((x) => names.includes(String(x.name)));
  const text = chain.map((x) => String(x.message ?? "")).join(" | ");
  const by = "the SDK's check of the access list" as const;
  const title = "Refused by the SDK's check of the access list";

  // First, because its message could hold any other words too. The relayer's own code for the same rule, recorded live
  // (reports/p1-permissions.json).
  if (/not_allowed_on_host_acl|not allowed on host acl/i.test(text)) return { by: "Zama's relayer", title: "Refused by Zama's relayer", text: "Zama's network checked the access list (ACL) itself, and your wallet has no access to this value." };
  if (is("DelegationNotFoundError")) return { by, title, text: "The chain's access list (ACL) shows no active permission from the holder for your wallet. The request never left this page." };
  if (is("DelegationExpiredError")) return { by, title, text: "The holder's permission for your wallet has expired. The request never left this page." };
  if (is("NotEntitledError")) {
    const who = /Account (0x[0-9a-fA-F]{40})/.exec(text)?.[1];
    return { by, title, text: `The chain's access list (ACL) does not let ${who ? short(who) : "this account"} read this value. The request never left this page.` };
  }
  // The same check one layer deeper: @fhevm/sdk throws these before it contacts the relayer.
  if (/is not delegated by 0x/i.test(text)) return { by, title, text: "The chain's access list (ACL) does not let you read this value as the holder's delegate. The request never left this page." };
  if (/is not authorized to (user )?decrypt/i.test(text)) return { by, title, text: "The chain's access list (ACL) does not allow this value to be read here. The request never left this page." };
  if (is("SigningRejectedError") || /user rejected|user denied/i.test(text)) return { by: "your wallet", title: "Nothing was read", text: "You rejected the signature in your wallet." };
  if (is("DelegationNotPropagatedError")) return { by: null, title: "Not readable yet", text: "Zama's network did not accept the request. A new permission can take a minute to arrive there. Nobody refused for good. Try again in a moment." };
  if (is("WalletAccountChangedError", "WalletNotConnectedError", "WalletAccountNotReadyError", "ChainMismatchError")) return { by: null, title: "Nothing was read", text: "The wallet changed its account or network. Check it and try again." };
  if (is("PageUpdated")) return { by: null, title: "Nothing was read", text: "A part of this page could not be loaded. The page may have been updated since you opened it. Reload it and try again." };
  if (is("TooLate")) return { by: null, title: "No answer", text: "Zama's network did not answer in time. It may be busy, and this is not a refusal. Try again in a moment." };
  if (chain.some((x) => x.statusCode === 429) || is("RpcRateLimitError") || /\b429\b|rate limit|too many requests/i.test(text)) return { by: null, title: "Nothing was read", text: "The service is busy right now. This is not a refusal. Try again in a moment." };
  return { by: null, title: "Nothing was read", text: `This is not a refusal: something did not work. The error says: "${printable(text)}"` };
}
