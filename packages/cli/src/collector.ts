import { setCollector } from "@stemma/records";

const FLOOR = 2_000_000_000;

setCollector(() => {
  if (process.memoryUsage.rss() > FLOOR) Bun.gc(true);
});
