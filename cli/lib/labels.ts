import { existsSync, readFileSync } from "node:fs";
import type { Addr } from "../core/events.js";

/** Accounts that belong to this project, so that nothing we planted is ever counted or shown as found in the wild. */
export type Labels = Record<Addr, { name: string; note: "our own test wallet" | "our own contract" | "seeded demo" }>;
export const LABELS_FILE = "data/labels.json";
export const readLabels = (path = LABELS_FILE): Labels => (existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Labels) : {});
