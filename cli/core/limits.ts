/**
 * How long the published site can go on growing (P6-A1). GitHub Pages takes 1 GB and a run has a time limit, so the job
 * says two weeks before a limit that it is near, not on the day when nothing can be published any more. Pure.
 */
export interface Load {
  /** events in the history, and how many of them came in the last day */
  events: number;
  lastDay: number;
  siteMB: number;
  /** the whole run, and how much of it went by while providers were asked. They are slow for other reasons than our size */
  seconds: number;
  waited?: number;
  memoryMB: number;
}
export const LIMITS = {
  siteMB: { most: 300, what: "The site has {n} MB of the {most} MB that we allow (GitHub allows 1,000)" },
  seconds: { most: 900, what: "Writing the data took {n} of at most {most} seconds" },
  memoryMB: { most: 12_000, what: "The job used {n} MB of the {most} MB it may use" },
} as const;
const EARLY_DAYS = 14;
/** blocks of 0.45 seconds in a day */
export const DAY_OF_BLOCKS = 192_000;

/** Everything grows with the history, so the last day tells when each limit is reached. */
export function warningsOf({ waited = 0, ...run }: Load): string[] {
  const l = { ...run, seconds: run.seconds - waited };
  const n = (x: number) => Math.round(x).toLocaleString("en-US");
  return (Object.keys(LIMITS) as (keyof typeof LIMITS)[]).flatMap((k) => {
    const { most, what } = LIMITS[k];
    const days = ((most / l[k] - 1) * l.events) / Math.max(1, l.lastDay);
    if (days >= EARLY_DAYS) return [];
    return [`${what.replace("{n}", n(l[k])).replace("{most}", n(most))}. ${days <= 0 ? "That is too much." : `At the last day's growth it is full in ${Math.floor(days)} days.`}`];
  });
}
