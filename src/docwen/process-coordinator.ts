import { clearTimeout, setTimeout } from "node:timers";

import { MachineReservations } from "./machine-recovery";
import { LocalCliError } from "./errors";

/** Store activation and an owned Machine Job cannot attach concurrently. */
export class DocWenProcessCoordinator {
  private busy = false;
  private readonly reservations = new MachineReservations();
  private readonly waiting: Array<{ start: () => void; interactive: boolean }> = [];

  async run<T>(operation: () => Promise<T>, signals: readonly (AbortSignal | undefined)[], timeoutMs: number, interactive = false): Promise<T> {
    this.reservations.assertAvailable();
    const release = await this.acquire(signals, timeoutMs, interactive);
    try {
      this.reservations.assertAvailable();
      if (signals.some((signal) => signal?.aborted)) throw this.cancelled();
      return await operation();
    } catch (error) {
      this.reservations.hold(error);
      throw error;
    } finally {
      release();
    }
  }

  private acquire(signals: readonly (AbortSignal | undefined)[], timeoutMs: number, interactive: boolean): Promise<() => void> {
    if (signals.some((signal) => signal?.aborted)) return Promise.reject(this.cancelled());
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cleanup = (): void => {
        if (timer !== undefined) clearTimeout(timer);
        for (const signal of signals) signal?.removeEventListener("abort", abort);
      };
      const fail = (error: LocalCliError): void => {
        const index = this.waiting.findIndex((item) => item.start === start);
        if (index < 0) return;
        this.waiting.splice(index, 1);
        cleanup();
        reject(error);
      };
      const abort = (): void => fail(this.cancelled());
      const start = (): void => {
        cleanup();
        this.busy = true;
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          const next = this.waiting.shift();
          if (next) next.start();
          else this.busy = false;
        });
      };
      if (!this.busy) { start(); return; }
      const index = interactive ? this.waiting.findIndex((item) => !item.interactive) : -1;
      if (index < 0) this.waiting.push({ start, interactive });
      else this.waiting.splice(index, 0, { start, interactive });
      for (const signal of signals) signal?.addEventListener("abort", abort, { once: true });
      timer = setTimeout(() => fail(new LocalCliError("cli_timeout", "DocWen process startup queue timed out.", { timeoutMs, phase: "queue" })), timeoutMs);
    });
  }

  private cancelled(): LocalCliError {
    return new LocalCliError("cli_cancelled", "DocWen process startup was cancelled.");
  }
}
