import type { Hex } from "../lib/rpc.js";
import type { SlimLog } from "../lib/slim.js";

/**
 * Events in a small form for the published site (P6-A1). Most of an event repeats: its transaction, its contract, its
 * kind, the addresses in it. Each of these is written once. What is left is mostly encrypted values and transaction
 * hashes, which nothing can make smaller. `unpack(pack(x))` is exactly `x`; the site check proves it for every file.
 */
export interface Packed {
  v: 1;
  /** kinds of events: "<first topic>|<number of topics>|<what each further word is: a address, w other>" */
  kinds: string[];
  /** every address once, 40 digits each. Rows of digits are in base 64: gzip cannot make them smaller than that */
  a: string;
  /**
   * every other 32-byte word once, in the order in which they first appear: the first 42 digits of each, and which of
   * `ends` follows. The end of an encrypted value holds only its chain and type, so there are few different ones.
   */
  w: string;
  ends: string[];
  end: number[];
  /** per transaction: hash (64 digits), block (as the step from the one before), index in the block, number of events */
  hash: string;
  block: number[];
  tx: number[];
  n: number[];
  /** per event: log index (as the step within the transaction), contract, kind */
  log: number[];
  by: number[];
  kind: number[];
  /** per word, in order: the address, or how many words ago the value was new (0: it is new now) */
  ra: number[];
  rw: number[];
  /** data that is not made of whole words */
  odd: string[];
}

const HEAD = 42;
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const TO = new Map(Array.from({ length: 4096 }, (_, i) => [i.toString(16).padStart(3, "0"), DIGITS[i >> 6]! + DIGITS[i & 63]!]));
const FROM = new Map([...TO].map(([hex, two]) => [two, hex]));
/** Three hexadecimal digits are two in base 64. */
function squeeze(hex: string): string {
  const out: string[] = [];
  for (let i = 0; i < hex.length; i += 3) out.push(TO.get(hex.slice(i, i + 3).padEnd(3, "0"))!);
  return out.join("");
}
/** The rows of `size` digits again. */
function rows(s: string, size: number): string[] {
  if (typeof s !== "string" || s.length % 2) throw new Error("the packed events are damaged");
  const parts: string[] = [];
  for (let i = 0; i < s.length; i += 2) {
    const x = FROM.get(s.slice(i, i + 2));
    if (x === undefined) throw new Error("the packed events are damaged");
    parts.push(x);
  }
  const hex = parts.join("");
  if (hex.length % size > 2) throw new Error("the packed events are damaged");
  return Array.from({ length: Math.floor(hex.length / size) }, (_, i) => hex.slice(i * size, (i + 1) * size));
}

const ZEROS = "0".repeat(24);
const plain = /^0x[0-9a-f]*$/;
const strip = (x: string): string => {
  if (!plain.test(x)) throw new Error("only small hexadecimal digits can be packed");
  return x.slice(2);
};

export function pack(logs: Iterable<SlimLog>): Packed {
  const [addresses, words, kinds, ends] = [new Map<string, number>(), new Map<string, number>(), new Map<string, number>(), new Map<string, number>()];
  const [a, w, hash]: string[][] = [[], [], []];
  const p: Omit<Packed, "kinds" | "a" | "w" | "ends" | "hash"> = { v: 1, end: [], block: [], tx: [], n: [], log: [], by: [], kind: [], ra: [], rw: [], odd: [] };
  const number = (m: Map<string, number>, k: string, list?: string[]) => {
    let i = m.get(k);
    if (i === undefined) {
      m.set(k, (i = m.size));
      list?.push(k);
    }
    return i;
  };
  const last = { hash: "", block: 0, tx: -1, log: 0 };
  for (const [block, tx, log, h, by, topics, data] of logs) {
    if (h !== last.hash || block !== last.block || tx !== last.tx) {
      hash!.push(strip(h));
      p.block.push(block - last.block);
      p.tx.push(tx);
      p.n.push(0);
      Object.assign(last, { hash: h, block, tx, log: 0 });
    }
    p.n[p.n.length - 1]!++;
    p.log.push(log - last.log);
    last.log = log;
    p.by.push(number(addresses, strip(by), a));
    const rest = strip(data);
    const whole = rest.length % 64 === 0;
    let what = `${topics[0] ?? ""}|${topics.length}|`;
    const word = (x: string) => {
      if (x.length !== 64) throw new Error("a topic must have 32 bytes");
      if (x.startsWith(ZEROS)) {
        what += "a";
        p.ra.push(number(addresses, x.slice(24), a));
      } else {
        what += "w";
        const known = words.get(x);
        if (known === undefined) {
          number(words, x);
          w!.push(x.slice(0, HEAD));
          p.end.push(number(ends, x.slice(HEAD)));
        }
        p.rw.push(known === undefined ? 0 : words.size - known);
      }
    };
    for (const t of topics.slice(1)) word(strip(t));
    if (whole) for (let i = 0; i < rest.length; i += 64) word(rest.slice(i, i + 64));
    else {
      what += "x";
      p.odd.push(rest);
    }
    p.kind.push(number(kinds, what));
  }
  return { ...p, kinds: [...kinds.keys()], ends: [...ends.keys()], a: squeeze(a!.join("")), w: squeeze(w!.join("")), hash: squeeze(hash!.join("")) };
}

/** Every address in the events, in the order in which `pack` first met them. */
export const addressesOf = (p: Packed): Hex[] => rows(p.a, 40).map((x): Hex => `0x${x}`);
/** Every other word and every transaction hash, 64 digits each, for the search for keys. */
export function numbersOf(p: Packed): string[] {
  if (!Array.isArray(p.end) || !Array.isArray(p.ends) || p.ends.some((x) => !/^[0-9a-f]{22}$/.test(x))) throw new Error("the packed events are damaged");
  const heads = rows(p.w, HEAD);
  if (heads.length !== p.end.length) throw new Error("the packed events are damaged");
  return [...heads.map((x, i) => `${x}${p.ends[p.end[i]!]}`), ...rows(p.hash, 64)];
}

/** The events again. Each address, value and hash is one string that all events share, which keeps a long list small. */
export function unpack(p: Packed): SlimLog[] {
  if (p?.v !== 1) throw new Error("the packed events have an unknown form");
  const short = addressesOf(p);
  const long = short.map((x): Hex => `0x${ZEROS}${x.slice(2)}`);
  const numbers = numbersOf(p).map((x): Hex => `0x${x}`);
  const words = numbers.slice(0, p.end.length);
  const hashes = numbers.slice(p.end.length);
  const kinds = p.kinds.map((k) => {
    const [first, topics, what] = k.split("|") as [Hex, string, string];
    return { first, topics: Number(topics), what };
  });
  const out: SlimLog[] = [];
  let [e, ia, iw, odd, seen, block] = [0, 0, 0, 0, 0, 0];
  const must = <T>(x: T | undefined): T => {
    if (x === undefined) throw new Error("the packed events are damaged");
    return x;
  };
  for (let t = 0; t < p.n.length; t++) {
    block += must(p.block[t]);
    let log = 0;
    for (let k = 0; k < p.n[t]!; k++, e++) {
      log += must(p.log[e]);
      const { first, topics, what } = must(kinds[p.kind[e]!]);
      const list: Hex[] = topics ? [first] : [];
      let data = "";
      for (const c of what) {
        if (c === "x") data = must(p.odd[odd++]);
        else {
          let x: Hex;
          if (c === "a") x = must(long[p.ra[ia++]!]);
          else {
            const ago = must(p.rw[iw++]);
            x = must(words[ago === 0 ? seen++ : seen - ago]);
          }
          if (list.length < topics) list.push(x);
          // One word of data is by far the most common case. It stays the shared string.
          else data = data === "" ? x : `${data}${x.slice(2)}`;
        }
      }
      out.push([block, must(p.tx[t]), log, must(hashes[t]), must(short[p.by[e]!]), list, (data.startsWith("0x") ? data : `0x${data}`) as Hex]);
    }
  }
  if (e !== p.kind.length || seen !== words.length || ia !== p.ra.length || iw !== p.rw.length || odd !== p.odd.length) throw new Error("the packed events are damaged");
  return out;
}
