import type { Addr } from "./events.js";
import type { Basis } from "./report.js";
import type { Meta } from "./tape.js";
import type { SlimLog } from "../lib/windows.js";

/** The files of the published site's `data` folder. The data job writes them and the page reads them. */

/** A range of blocks whose events two other providers confirmed before they were published. */
export interface Checked {
  from: number;
  to: number;
  events: number;
  acl: string;
  tokens: string;
}
/** data/index.json */
export interface SiteIndex {
  format: 1;
  asOf: Basis;
  /** every provider that supplied a part of the history: none of them may confirm it (ADR-012) */
  builtFrom: string[];
  checked: Checked[];
  holders: number;
  /** the git commit that built the site */
  commit: string | null;
  /** the last events of the access list. A provider that does not return them cannot be trusted with newer ones */
  anchor: SlimLog[];
}
/**
 * data/names/<first two digits>.json: which addresses have a file, and how many events are in it. It always exists, so a
 * missing holder file is never mistaken for "no history". Negative: too many events for a file.
 */
export interface Shard {
  block: number;
  holders: Record<Addr, number>;
}
/** data/delegations.json and data/disclosures.json: events up to `block` that concern everyone */
export interface Shared {
  block: number;
  logs: SlimLog[];
}
/** data/tokens.json: every contract that ever emitted a confidential token's event */
export interface Tokens {
  block: number;
  tokens: Meta["tokens"];
}
