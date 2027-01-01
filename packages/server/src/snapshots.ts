
export interface Answer {
  status: number;
  body: string;
}

export interface Built {
  data_identity: string;
  entries: number;
  warnings: { code: string; message: string; records: string[] }[];
}

export interface SnapshotProcess {
  build(): Promise<Built>;
  identity(): Promise<string>;
  ask(route: string, body: unknown): Promise<Answer>;
  stop(): void;
  readonly ended: Promise<void>;
}

export interface Inputs<S> {
  scan(): Promise<S>;
  changed(since: S): Promise<boolean>;
  mayShowTheSame(a: S, b: S): boolean;
}

export type Verdict =
  | { state: "current"; data_identity: string; process: SnapshotProcess }
  | { state: "rebuilding" }
  | { state: "failed"; message: string };

export type SnapshotEvent =
  | { kind: "changed" }
  | { kind: "unchanged"; ms: number }
  | { kind: "built"; built: Built; ms: number }
  | { kind: "failed"; message: string };

interface Held<S> {
  process: SnapshotProcess;
  built: Built;
  scan: S;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class Snapshots<S> {
  private held: Held<S> | undefined;
  private state: "current" | "rebuilding" | "failed" = "rebuilding";
  private message = "";
  private failedAt: S | undefined;
  private stopped = false;
  private starting: SnapshotProcess | undefined;
  private running: Promise<unknown> = Promise.resolve();
  private queued: Promise<Verdict> | undefined;

  constructor(private readonly inputs: Inputs<S>, private readonly spawn: () => SnapshotProcess, private readonly on: (event: SnapshotEvent) => void = () => {}) {}

  async start(): Promise<Built> {
    const scan = await this.inputs.scan();
    return (await this.buildFrom(scan)).built;
  }

  private async buildFrom(scan: S): Promise<Held<S>> {
    const process = this.spawn();
    this.starting = process;
    try {
      if (this.stopped) throw new Error("The server is stopping.");
      const built = await process.build();
      if (this.stopped) throw new Error("The server is stopping.");
      const held = { process, built, scan };
      this.held = held;
      this.state = "current";
      void process.ended.then(() => {
        if (this.stopped || this.held !== held) return;
        this.held = undefined;
        this.state = "rebuilding";
        void this.refresh();
      });
      return held;
    } catch (error) {
      process.stop();
      throw error;
    } finally {
      this.starting = undefined;
    }
  }

  check(): Promise<Verdict> {
    if (this.queued) return this.queued;
    const next = this.running.then(() => {
      this.queued = undefined;
      const scanned = this.scanOnce();
      this.running = scanned.catch(() => {});
      return scanned;
    });
    this.queued = next;
    return next;
  }

  private async scanOnce(): Promise<Verdict> {
    if (this.state === "current" && this.held) {
      const held = this.held;
      const changed = await this.inputs.changed(held.scan);
      if (this.held === held && this.state === "current") {
        if (!changed) return { state: "current", data_identity: held.built.data_identity, process: held.process };
        this.state = "rebuilding";
        this.on({ kind: "changed" });
        void this.refresh();
      }
    } else if (this.state === "failed" && this.failedAt !== undefined && (await this.inputs.changed(this.failedAt))) {
      this.state = "rebuilding";
      this.on({ kind: "changed" });
      void this.refresh();
    }
    return this.state === "failed" ? { state: "failed", message: this.message } : { state: "rebuilding" };
  }

  private async refresh(): Promise<void> {
    const began = Date.now();
    let scan: S | undefined;
    try {
      scan = await this.inputs.scan();
      const held = this.held;
      if (held && this.inputs.mayShowTheSame(held.scan, scan)) {
        const identity = await held.process.identity();
        if (this.stopped) return;
        if (this.held === held && identity === held.built.data_identity) {
          held.scan = scan;
          this.state = "current";
          this.on({ kind: "unchanged", ms: Date.now() - began });
          return;
        }
      }
      this.held = undefined;
      held?.process.stop();
      await held?.process.ended;
      const next = await this.buildFrom(scan);
      this.on({ kind: "built", built: next.built, ms: Date.now() - began });
    } catch (error) {
      if (this.stopped) return;
      const held = this.held;
      this.held = undefined;
      held?.process.stop();
      this.state = "failed";
      this.message = messageOf(error);
      this.failedAt = scan;
      this.on({ kind: "failed", message: this.message });
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    const processes = [this.held?.process, this.starting].filter((p) => p !== undefined);
    this.held = undefined;
    this.state = "failed";
    this.message = "The server is stopping.";
    for (const process of processes) process.stop();
    await Promise.all(processes.map((p) => p.ended));
  }
}
