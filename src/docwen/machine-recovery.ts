import { clearTimeout, setTimeout } from "node:timers";
import { isUnconfirmedCleanupFailure, LocalCliError } from "./errors";

/** A callback can outlive the client's bounded wait, including a nested stage capture. */
export class FileUsers {
  private readonly pending = new Set<Promise<void>>();

  track<T>(work: Promise<T>): Promise<T> {
    const settled = work.then(() => undefined, () => undefined);
    this.pending.add(settled);
    void settled.then(() => this.pending.delete(settled));
    return work;
  }

  get busy(): boolean { return this.pending.size > 0; }

  /** Allow in-flight local stream finalizers to finish without waiting on a hung Vault callback. */
  async settleBriefly(): Promise<void> {
    if (!this.busy) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const grace = new Promise<void>(resolve => { timer = setTimeout(resolve, 250); });
    try { await Promise.race([this.drain(), grace]); }
    finally { clearTimeout(timer); }
  }

  async drain(): Promise<void> {
    while (this.pending.size) await Promise.all(this.pending);
  }
}

// Only the originating owner may supply proof. Never put handles, local paths
// or callbacks on serializable error details. A failed proof stays blocked.
const proofs = new WeakMap<LocalCliError, Promise<boolean>>();
const refused = new WeakSet<LocalCliError>();

export function retainOwner(error: LocalCliError, proof: Promise<boolean>, files: FileUsers): LocalCliError {
  if (proofs.has(error)) throw new Error("Machine cleanup proof already registered.");
  proofs.set(error, Promise.all([proof, files.drain()]).then(([stopped]) => stopped, () => false));
  return error;
}

export function retained(error: unknown): error is LocalCliError {
  return isUnconfirmedCleanupFailure(error) && !refused.has(error);
}

export function afterRelease(error: LocalCliError, release: () => void): void {
  void proofs.get(error)?.then(stopped => { if (stopped) release(); });
}

/** Each late close clears only its own reservation, even for concurrent Linux sessions. */
export class MachineReservations {
  private readonly blocked = new Set<LocalCliError>();

  get held(): boolean { return this.blocked.size > 0; }

  hold(error: unknown): void {
    if (!retained(error) || this.blocked.has(error)) return;
    this.blocked.add(error);
    afterRelease(error, () => this.blocked.delete(error));
  }

  assertAvailable(): void {
    const [owner] = this.blocked;
    if (!owner) return;
    // A refused launch cannot borrow the previous session's recovery handle.
    const error = new LocalCliError(owner.code, owner.message, { ...owner.details });
    refused.add(error);
    throw error;
  }
}
