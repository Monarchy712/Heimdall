import { decodeFunctionData, type Hex } from "viem";
import { NOW, node, raw, siteOf, timeOf } from "../../cli/test/mocksite.js";
import { A, encode, World } from "../../cli/test/world.js";
import { ACL_ABI, OBSERVER_ABI, TOKEN_ABI_V1 } from "../../cli/lib/abi.js";
import { CHAIN } from "../../cli/lib/chains.js";
import type { Labels } from "../../cli/lib/labels.js";
import { PUBLIC_RPCS, type PublicRpc } from "../../cli/lib/public-rpcs.js";
import type { GetJson } from "../../cli/core/load.js";

/** What happens to the next transactions of the test wallet. */
export type Fate = "mined" | "reverted" | "stuck" | "lost" | "replaced";
/** mute: it knows blocks and transactions, but does not answer view calls */
export type Failure = "down" | "busy" | "hole" | "lies" | "mute";

/** A small chain behind the page's provider addresses, and a transaction pool. It answers JSON-RPC like a real node. */
export class MockChain {
  head: number;
  fate: Fate = "mined";
  failures = new Map<PublicRpc, Failure>();
  private txs = new Map<Hex, { ok: boolean; block: number | null; from: Hex; to: Hex }>();
  private used = 7;
  private nodes = new Map<string, ReturnType<typeof node>>();
  asked = new Map<string, number>();
  readonly site: GetJson;
  constructor(
    public world: World,
    cut: number,
    o: { change?: (path: string, v: any) => unknown; labels?: Labels } = {},
  ) {
    this.head = world.block + 4;
    this.site = siteOf(world, cut, o.change, o.labels);
  }
  private node(name: string) {
    const key = `${name}|${this.head}|${this.world.events.length}`;
    let n = this.nodes.get(key);
    if (!n) this.nodes.set(key, (n = node(name, this.world, this.head, { contracts: name === "publicnode" ? 10 : null, lie: this.failures.get(name as PublicRpc) === "lies" ? "grant" : undefined })));
    return n.rpc;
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
      for (const e of this.world.events) if (e.block === this.world.block) e.hash = hash;
      this.head = this.world.block + 1;
      this.txs.set(hash, { ok: this.fate === "mined", block: this.world.block, from, to });
    }
    return hash;
  }
  /** A waiting transaction gets into a block after all. */
  mine(hash: Hex, data: Hex) {
    const t = this.txs.get(hash)!;
    this.world.block = this.head + 1;
    this.world.tx((w) => this.emit(w, t.from, t.to, data));
    for (const e of this.world.events) if (e.block === this.world.block) e.hash = hash;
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
    const low = (x: string) => x.toLowerCase();
    if (low(to) === low(CHAIN.acl)) {
      const q = read(ACL_ABI)!;
      if (q.functionName === "revokeDelegationForUserDecryption") return w.delegate(low(from), low(q.args[0]), low(q.args[1]), 0n);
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
      case "eth_getLogs":
        if (this.failures.get(name) === "hole") return [];
        return n.getLogs({ address: p[0].address, topics: p[0].topics }, BigInt(p[0].fromBlock), BigInt(p[0].toBlock));
      case "eth_call":
        if (this.failures.get(name) === "mute") throw new Error("this node does not answer that");
        return n.call(p[0].to, p[0].data, "latest");
      case "eth_getCode":
        return n.getCode(p[0], "latest");
      case "eth_getTransactionCount":
        return hex(this.used);
      case "eth_getTransactionByHash":
        return this.txs.has(p[0]) ? { hash: p[0] } : null;
      case "eth_getTransactionReceipt": {
        const t = this.txs.get(p[0]);
        if (t && t.block === null) return null;
        const events = this.world.events.filter((e) => e.hash === p[0]);
        if (!t && !events.length) return null;
        return { transactionHash: p[0], status: !t || t.ok ? "0x1" : "0x0", blockNumber: hex(t?.block ?? events[0]!.block), from: t?.from ?? A("0"), to: t?.to ?? null, logs: events.map(encode).map(raw) };
      }
      default:
        throw new Error(`the mock provider does not support ${method}`);
    }
  }
}
export const hostOf = (n: PublicRpc) => new URL(PUBLIC_RPCS[n]).host;
export const providerAt = (host: string) => (Object.keys(PUBLIC_RPCS) as PublicRpc[]).find((n) => hostOf(n) === host) ?? null;
export { NOW, timeOf };
