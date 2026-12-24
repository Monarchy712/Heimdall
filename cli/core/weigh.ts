/**
 * What a total would tell because of the amounts in it (P6-C1). The contract counts payments, but it cannot see that one
 * of them is 0. Anybody can send an empty payment, without owning a token, so "at least 2 payments" protects nothing by
 * itself. Only the holder can read the amounts before a total is made, so the holder's own wallet looks at them.
 * Neither text holds an amount.
 */
export interface Weight {
  /** why this total must not be made. null: nothing speaks against it */
  refuse: string | null;
  /** what the holder should know before going on */
  warn: string | null;
}
const plural = (n: number) => `${n.toLocaleString("en-US")} payment${n === 1 ? "" : "s"}`;
export function weigh(values: readonly bigint[]): Weight {
  const above = values.filter((v) => v > 0n);
  if (!above.length) return { refuse: `Every one of these ${plural(values.length)} is 0, so a total of 0 would show each of them.`, warn: null };
  if (above.length === 1) return { refuse: `Only 1 of these ${plural(values.length)} is above 0, so the total would be that payment. Anybody can send an empty payment to cause this. Choose a longer period.`, warn: null };
  const total = above.reduce((a, b) => a + b, 0n);
  if (total >= 2n ** 64n) return { refuse: "These payments add up to more than an encrypted number of 64 bits can hold, so the auditor would read a wrong total. Choose a shorter period.", warn: null };
  const largest = above.reduce((a, b) => (a > b ? a : b));
  if (largest * 20n > total * 19n) return { refuse: null, warn: "One payment makes up more than 95% of this total, so the auditor learns that payment almost exactly." };
  if (above.length === values.length && above.every((v) => v === largest)) return { refuse: null, warn: `All ${plural(values.length)} are the same amount, so the total divided by ${values.length} is each of them.` };
  return { refuse: null, warn: null };
}
