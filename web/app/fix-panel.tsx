import type { Finding } from "../../cli/core/fix.js";
import type { View } from "../../cli/core/load.js";

export function FixPanel({ f }: { view: View; id: string; f: Finding | null }) {
  if (!f?.call) return null;
  return (
    <section class="part">
      <h2>End it</h2>
      <p>{f.call.text}</p>
      <p class="none">Ending it from this page comes with the next version. Until then: npm run heimdall -- fix plan</p>
    </section>
  );
}
