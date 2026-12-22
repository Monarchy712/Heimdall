import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, hexToString, stringToHex, type Hex } from "viem";
import { readDisclosure } from "../../cli/core/disclosure.js";
import { DISCLOSE_WITH } from "../../cli/core/total.js";
import { makeRpc } from "../../cli/lib/rpc.js";
import type { SlimLog } from "../../cli/lib/slim.js";
import { DISCLOSED } from "../../cli/core/site.js";
import { NOW, node, raw, siteOf, timeOf } from "../../cli/test/mocksite.js";
import { A, E, encode, World } from "../../cli/test/world.js";
import { ACL_ABI, DISCLOSURE_ABI, OBSERVER_ABI, TOKEN_ABI_V1 } from "../../cli/lib/abi.js";
import { CHAIN } from "../../cli/lib/chains.js";
import type { Labels } from "../../cli/lib/labels.js";
import { PUBLIC_RPCS, type PublicRpc } from "../../cli/lib/public-rpcs.js";
import type { GetJson } from "../../cli/core/load.js";

const low = (x: string) => x.toLowerCase();
export const SD = low(DISCLOSE_WITH) as Hex;
/** The real code, from `forge build`: the page compares its hash with the deployed one. */
const CODE = (JSON.parse(readFileSync("out/ScopedDisclosure.sol/ScopedDisclosure.json", "utf8")) as { deployedBytecode: { object: Hex } }).deployedBytecode.object;

/**
 * What Zama's SDK asks Zama's own contracts before it signs: versions, signers, the domain. These answers were recorded
 * from chain 97 (RECORD=1 asks a public node and saves new ones), so the SDK runs against true values.
 */
const FILE = "web/test/zama-facts.json";
const facts = JSON.parse(existsSync(FILE) ? readFileSync(FILE, "utf8") : "{}") as Record<string, Hex>;
async function zama(to: string, data: Hex, e: unknown): Promise<Hex> {
  const key = `${low(to)} ${data}`;
  if (!facts[key] && process.env.RECORD) {
    facts[key] = await makeRpc(PUBLIC_RPCS.bnbchain).call(to as Hex, data, "latest");
    writeFileSync(FILE, `${JSON.stringify(facts, null, 1)}\n`);
  }
  if (!facts[key]) throw e;
  return facts[key];
}

/** What happens to the next transactions of the test wallet. */
export type Fate = "mined" | "reverted" | "stuck" | "lost" | "replaced";
/** mute: it knows blocks and transactions, but does not answer view calls */
export type Failure = "down" | "busy" | "hole" | "lies" | "mute";

/** A small chain behind the page's provider addresses, and a transaction pool. It answers JSON-RPC like a real node. */
export class MockChain {
  head: number;
  fate: Fate = "mined";
  /** receipts hold an event that cannot follow the ones before it */
  badReceipts = false;
  /** test BNB of every wallet, in wei */
  balance = 10n ** 16n;
  failures = new Map<PublicRpc, Failure>();
  private txs = new Map<Hex, { ok: boolean; block: number | null; from: Hex; to: Hex }>();
  private used = 7;
  private nodes = new Map<string, ReturnType<typeof node>>();
  asked = new Map<string, number>();
  readonly site: GetJson;
  /** this provider leaves out every event of one block, and nothing else about it is wrong (P6-A2) */
  hidden: { by: PublicRpc; block: number } | null = null;
  /** what the relayer answers to a request that reaches it */
  relayer: "refuses" | "busy" | "down" = "down";
  /** the words next to the relayer's own code for a refusal */
  relayerSays = "Not allowed on host ACL: ACL check failed for 1 handle(s)";
  /** events of the disclosure contract, which are no part of the holder's history */
  totals: SlimLog[] = [];
  /** the contract's own reason to refuse the next disclosure, as it would answer a trial call */
  refuses: Hex | null = null;
  constructor(
    public world: World,
    cut: number,
    o: { change?: (path: string, v: any) => unknown; labels?: Labels } = {},
  ) {
    this.head = world.block + 4;
    const base = siteOf(world, cut, o.change, o.labels);
    this.site = async (path) => (path === DISCLOSED ? { block: cut, logs: this.totals.filter((l) => l[0] <= cut) } : base(path));
  }
  private node(name: string) {
    const key = `${name}|${this.head}|${this.world.events.length}|${this.failures.get(name as PublicRpc)}`;
    let n = this.nodes.get(key);
    if (!n) this.nodes.set(key, (n = node(name, this.world, this.head, { contracts: name === "publicnode" ? 10 : null, lie: this.failures.get(name as PublicRpc) === "lies" ? "grant" : undefined, disclosures: (c, id) => this.stored(c, id) })));
    return n.rpc;
  }

  private stored(contract: Hex, id: bigint): Hex | null {
    const d = readDisclosure(this.totals, contract, id);
    return d && encodeFunctionResult({ abi: DISCLOSURE_ABI, functionName: "disclosures", result: [getAddress(d.holder), BigInt(d.amounts.length), !!d.closed, !!d.cancelled, getAddress(d.auditor), getAddress(d.token), d.total ?? (`0x${"0".repeat(64)}` as Hex)] });
  }
  /** What the contract emits for one disclosure in this block, and the access it gives. */
  disclose(w: World, holder: Hex, o: { auditor: Hex; token: Hex; direction?: number; from: number; to: number; label: string; amounts: Hex[]; id?: bigint; closed?: boolean }): bigint {
    const id = o.id ?? BigInt(new Set(this.totals.map((l) => l[5][1])).size + 1);
    const total = E(`total ${id}`);
    const t = (types: string[], v: unknown[]) => encodeAbiParameters(types.map((type) => ({ type })), v as never);
    const topics = (eventName: "Opened" | "Added" | "Closed") => encodeEventTopics({ abi: DISCLOSURE_ABI, eventName, args: { id, holder, auditor: o.auditor } } as never) as Hex[];
    const put = (n: number, x: Hex[], data: Hex) => this.totals.push([w.block, 0, 100 + n, `0x${w.block.toString(16).padStart(64, "0")}`, SD, x, data]);
    put(0, topics("Opened"), t(["address", "uint8", "uint256", "uint256", "bytes32"], [o.token, o.direction ?? 0, BigInt(o.from), BigInt(o.to), stringToHex(o.label, { size: 32 })]));
    put(1, topics("Added"), t(["bytes32[]"], [o.amounts]));
    if (o.closed === false) return id;
    for (const a of [SD, holder, o.auditor]) w.allow(SD, a, total);
    put(2, topics("Closed"), t(["bytes32", "uint256"], [total, BigInt(o.amounts.length)]));
    return id;
  }

  /** The wallet sends: the events of the call appear in a new block, as the contract would emit them. */
  send(from: Hex, to: Hex, data: Hex): Hex {
    const hash: Hex = `0x${(this.txs.size + 0xf1).toString(16).padStart(64, "0")}`;
    if (this.fate === "stuck") this.txs.set(hash, { ok: true, block: null, from, to });
    if (this.fate === "replaced") this.used++;
    if (this.fate === "mined" || this.fate === "reverted") {
      this.used++;
      this.world.block = this.head + 1;
      this.world.tx((w) => this.fate === "mined" && this.emit(w, from, to, data));
      this.name(hash);
      this.head = this.world.block + 1;
      this.txs.set(hash, { ok: this.fate === "mined", block: this.world.block, from, to });
    }
    return hash;
  }
  private name(hash: Hex) {
    for (const e of this.world.events) if (e.block === this.world.block) e.hash = hash;
    for (const l of this.totals) if (l[0] === this.world.block) l[3] = hash;
  }
  /** A waiting transaction gets into a block after all. */
  mine(hash: Hex, data: Hex) {
    const t = this.txs.get(hash)!;
    this.world.block = this.head + 1;
    this.world.tx((w) => this.emit(w, t.from, t.to, data));
    this.name(hash);
    this.head = this.world.block + 1;
    this.used++;
    t.block = this.world.block;
  }
  private emit(w: World, from: Hex, to: Hex, data: Hex) {
    const read = (abi: any) => {
      try {
        return decodeFunctionData({ abi, data }) as { functionName: string; args: any[] };
      } catch {
        return null;
      }
    };
    if (low(to) === low(CHAIN.acl)) {
      const q = read(ACL_ABI)!;
      if (q.functionName === "multicall") return void (q.args[0] as Hex[]).forEach((c) => this.emit(w, from, to, c));
      if (q.functionName === "allow") return w.allow(low(from), low(q.args[1]), q.args[0]);
      if (q.functionName === "revokeDelegationForUserDecryption") return w.delegate(low(from), low(q.args[0]), low(q.args[1]), 0n);
    }
    const d = read(DISCLOSURE_ABI);
    if (d?.functionName === "disclose") {
      const [auditor, token, direction, first, last, label, amounts] = d.args;
      return this.disclose(w, low(from) as Hex, { auditor: low(auditor) as Hex, token: low(token) as Hex, direction, from: Number(first), to: Number(last), label: hexToString(label, { size: 32 }), amounts });
    }
    const o = read(TOKEN_ABI_V1);
    if (o?.functionName === "setOperator") return w.operator(low(to), low(from), low(o.args[0]), Number(o.args[1]));
    const s = read(OBSERVER_ABI);
    if (s?.functionName === "setObserver") return w.observer(low(to), low(from), A("watcher"), low(s.args[1]));
    throw new Error("the mock chain does not know this call");
  }

  /** One provider's answer to one request. */
  async rpc(name: PublicRpc, method: string, p: any[]): Promise<unknown> {
    this.asked.set(name, (this.asked.get(name) ?? 0) + 1);
    const n = this.node(name);
    const hex = (x: number | bigint) => `0x${x.toString(16)}`;
    switch (method) {
      case "eth_chainId":
        return "0x61";
      case "eth_getBlockByNumber": {
        const b = /^0x/.test(p[0]) ? Number(p[0]) : this.head;
        const h = await n.getBlockHeader(BigInt(b));
        return b > this.head ? null : { number: hex(b), hash: h.hash, timestamp: hex(h.timestamp) };
      }
      case "eth_getLogs": {
        if (this.failures.get(name) === "hole") return [];
        const all = [
          ...(await n.getLogs({ address: p[0].address, topics: p[0].topics }, BigInt(p[0].fromBlock), BigInt(p[0].toBlock))),
          ...this.totals.filter((l) => l[0] >= Number(p[0].fromBlock) && l[0] <= Number(p[0].toBlock) && [p[0].address].flat().some((a: string) => a && low(a) === SD) && [p[0].topics[0]].flat().includes(l[5][0]) && (!p[0].topics[1] || p[0].topics[1] === l[5][1])).map(raw),
        ];
        return this.hidden?.by === name ? all.filter((l) => Number(l.blockNumber) !== this.hidden!.block) : all;
      }
      case "eth_call":
        if (this.failures.get(name) === "mute") throw new Error("this node does not answer that");
        if (low(p[0].to) === SD && decodeFunctionData({ abi: DISCLOSURE_ABI, data: p[0].data }).functionName === "disclose") {
          if (this.refuses) throw Object.assign(new Error("execution reverted"), { data: this.refuses });
          return hex(1).replace("0x", `0x${"0".repeat(63)}`);
        }
        return n.call(p[0].to, p[0].data, "latest").catch((e: unknown) => zama(p[0].to, p[0].data, e));
      case "eth_getCode":
        if (low(p[0]) === SD) return CODE;
        return n.getCode(p[0], "latest");
      case "eth_getBalance":
        return hex(this.balance);
      case "eth_getTransactionCount":
        return hex(this.used);
      case "eth_getTransactionByHash":
        return this.txs.has(p[0]) ? { hash: p[0] } : null;
      case "eth_getTransactionReceipt": {
        const t = this.txs.get(p[0]);
        if (t && t.block === null) return null;
        const events = this.world.events.filter((e) => e.hash === p[0]);
        if (!t && !events.length) return null;
        return { transactionHash: p[0], status: !t || t.ok ? "0x1" : "0x0", blockNumber: hex(t?.block ?? events[0]!.block), from: t?.from ?? A("0"), to: t?.to ?? null, logs: [...events.map((e) => encode(this.badReceipts && e.kind === "revoke" ? { ...e, counter: e.counter + 5n } : e)), ...this.totals.filter((l) => l[3] === p[0])].map(raw) };
      }
      default:
        throw new Error(`the mock provider does not support ${method}`);
    }
  }
}
export const hostOf = (n: PublicRpc) => new URL(PUBLIC_RPCS[n]).host;
export const providerAt = (host: string) => (Object.keys(PUBLIC_RPCS) as PublicRpc[]).find((n) => hostOf(n) === host) ?? null;
export { NOW, timeOf };
