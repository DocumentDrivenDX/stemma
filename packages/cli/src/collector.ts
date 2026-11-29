// Gives records the means to free what it has let go, which it cannot reach
// itself. Imported for its effect by each entry point that reads a whole project.
import { setCollector } from "@stemma/records";

/** Resident bytes below which nothing is collected, so that a small run is never slowed. */
const FLOOR = 2_000_000_000;

setCollector(() => {
  if (process.memoryUsage.rss() > FLOOR) Bun.gc(true);
});
