import { A, FOREVER, World } from "../../cli/test/world.js";
import { MockChain, NOW } from "./chain.js";
import type { Labels } from "../../cli/lib/labels.js";

/** The invented treasury of the browser tests: an operator, a delegate, an auditor with one amount, and a normal payment. */
export const TREASURY = A("treasury");
export const NEVER = 2 ** 48 - 1;
export function company(o: { change?: (path: string, v: any) => unknown; labels?: Labels; later?: (w: World) => void } = {}): MockChain {
  const w = new World()
    .transfer("T", "client", "treasury", "p1")
    .tx((x) => x.operator("T", "treasury", "bot", NEVER))
    .tx((x) => x.delegate("treasury", "helper", "T", FOREVER))
    .transfer("T", "client", "treasury", "p2")
    .tx((x) => x.allow("treasury", "auditor", "p1"))
    .transfer("T", "treasury", "supplier", "p3");
  const cut = w.block + 1;
  w.block += 2;
  o.later?.(w);
  return new MockChain(w, cut, o);
}
export { A, FOREVER, NOW };
