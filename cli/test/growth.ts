/** For 8 times as much work, linear code needs about 8 times as long, and code that looks at everything again for each item 64 times. This is in between. */
export const LINEAR = 24;
/**
 * How many times longer the work takes when there is 8 times as much of it. A busy computer makes one measurement longer,
 * never shorter, so the shortest of three counts, and a bad result is measured again. Slow code stays slow each time.
 * Until 23 Dec 2026 these tests compared 4 with 16 times, once, and failed now and then on a busy computer (P7-D).
 */
export function growth(work: (n: number) => () => unknown, n: number): number {
  const time = (size: number) => {
    const run = work(size);
    const t = performance.now();
    run();
    return performance.now() - t;
  };
  for (let i = 0; i < 5; i++) time(n);
  let least = Infinity;
  for (let attempt = 0; attempt < 3 && least >= LINEAR; attempt++) {
    let [few, many] = [Infinity, Infinity];
    for (let i = 0; i < 3; i++) [few, many] = [Math.min(few, time(n)), Math.min(many, time(8 * n))];
    least = Math.min(least, many / few);
  }
  return least;
}
