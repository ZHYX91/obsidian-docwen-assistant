import { setTimeout, clearTimeout } from "node:timers";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { linuxOwnerErrorDetails, spawnLinuxOwnedMachine, type LinuxOwner } from "./linux-native-owner";
import { PassThrough } from "node:stream";
import type { ExitStatus, Owner } from "@zhyx91/docwen-machine-client";
import { LocalCliError } from "./errors";
import { docWenChildEnvironment, normalizeDocWenLaunchTarget, type DocWenLaunchTarget } from "./process-launch";
import {
  spawnWindowsOwnedMachineProcess,
  windowsMachineOwnerDetails,
  WINDOWS_MACHINE_OWNER_FAILURE_EXIT,
  WINDOWS_MACHINE_TARGET_NOT_FOUND_EXIT,
  WINDOWS_MACHINE_TARGET_CREATE_FAILED_EXIT,
  WINDOWS_MACHINE_OWNER_READY,
  WINDOWS_MINIMUM_DOCWEN_VERSION,
} from "./windows-machine-owner";

/** Attach every listener synchronously, before a managed child can report readiness or fail. */
export class MachineOwner implements Owner {
  readonly ready: Promise<void>;
  readonly exit: Promise<ExitStatus>;
  readonly stdout;
  readonly stderr = new PassThrough();
  failure?: LocalCliError;
  status?: ExitStatus;
  private readonly closed: Promise<ExitStatus>;
  private stopped = false;

  static create(rawTarget: string | DocWenLaunchTarget, assertStartAllowed: () => void, signal: AbortSignal): MachineOwner {
    const target = normalizeDocWenLaunchTarget(rawTarget);
    assertStartAllowed();
    if (process.platform === "win32") {
      const child = spawnWindowsOwnedMachineProcess(target, assertStartAllowed);
      return new MachineOwner(target, signal, child);
    }
    if (process.platform === "linux") {
      try {
        const { child, ownership } = spawnLinuxOwnedMachine(target.executable, {
          cwd: target.cwd, env: docWenChildEnvironment(), shell: false, windowsHide: true,
        });
        return new MachineOwner(target, signal, child, ownership);
      } catch (error) {
        if (error instanceof LocalCliError && error.code === "cli_platform_unsupported") throw error;
        throw new LocalCliError("cli_spawn_failed", "Unable to start the Linux Machine lifetime owner.", {
          ownershipState: "linux_supervisor", ...linuxOwnerErrorDetails(error),
        });
      }
    }
    throw new LocalCliError("cli_platform_unsupported", "Machine ownership requires Windows or Linux x64/arm64.", { platform: process.platform, arch: process.arch });
  }

  private constructor(
    target: DocWenLaunchTarget,
    private readonly signal: AbortSignal,
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly linux?: LinuxOwner,
  ) {
    this.stdout = child.stdout;
    const ready = deferred<void>();
    const exit = deferred<ExitStatus>();
    this.ready = ready.promise;
    this.exit = exit.promise;
    // Observe early process failures even if client observer installation fails.
    void this.ready.catch(() => undefined);
    void this.exit.catch(() => undefined);
    let started = !!linux;
    if (linux) {
      // Do not send initialize before the supervisor has cleaned its image and
      // acknowledged launch. A cancellation before READY must withhold START.
      const stopStartup = (): void => linux.stop();
      signal.addEventListener("abort", stopStartup, { once: true });
      if (signal.aborted) stopStartup();
      void linux.ready.then(() => {
        signal.removeEventListener("abort", stopStartup);
        ready.resolve();
      }, () => {
        signal.removeEventListener("abort", stopStartup);
        ready.reject(new LocalCliError("cli_spawn_failed", "Linux owner did not start.", {
          ownershipState: "linux_supervisor", ...linux.diagnostics,
        }));
      });
    }
    const fail = (failure: LocalCliError): void => {
      this.failure ??= failure;
      ready.reject(failure);
      exit.reject(failure);
    };
    child.stdin.on("error", (error) => fail(stdinWriteError(error)));
    child.stdout.on("error", () => { /* The client observes this stream directly, including failures. */ });
    child.stderr.on("error", () => fail(new LocalCliError("cli_protocol_error", "Machine stderr failed.")));
    child.on("error", (error) => {
      const missing = target.mode === "automatic" && isErrno(error, "ENOENT");
      fail(new LocalCliError(missing ? "cli_alias_not_found" : "cli_spawn_failed", "DocWen process failed.", {
        mode: target.mode,
        ...(linux ? { ownershipState: "linux_supervisor", ...linux.diagnostics }
          : windowsMachineOwnerDetails(child.pid ? "owner_runtime" : "owner_spawn", error)),
      }));
    });

    // Only this reader consumes the Windows control record. Forward every diagnostic byte.
    const marker = Buffer.from(WINDOWS_MACHINE_OWNER_READY);
    let prefix = Buffer.alloc(0);
    const forward = (bytes: Buffer): void => {
      if (!this.stderr.write(bytes)) child.stderr.pause();
    };
    this.stderr.on("drain", () => child.stderr.resume());
    child.stderr.on("data", (chunk: Buffer) => {
      if (started) return forward(chunk);
      const data = Buffer.concat([prefix, chunk]);
      const newline = data.indexOf(10);
      if (newline >= 0 && (data.subarray(0, newline).equals(marker)
        || (data[newline - 1] === 13 && data.subarray(0, newline - 1).equals(marker)))) {
        started = true;
        prefix = Buffer.alloc(0);
        ready.resolve();
        forward(data.subarray(newline + 1));
      } else if (data.length > 256) {
        fail(new LocalCliError("cli_protocol_error", "Invalid Windows owner readiness record."));
        child.stderr.resume();
      } else prefix = data;
    });
    child.stderr.on("end", () => this.stderr.end(prefix));
    this.closed = new Promise((resolve) => {
      child.once("close", (code, signal) => {
        this.status = { code, signal: signal ?? null };
        if (!started || (!linux && (code === WINDOWS_MACHINE_TARGET_NOT_FOUND_EXIT || code === WINDOWS_MACHINE_TARGET_CREATE_FAILED_EXIT))) fail(windowsOwnerEarlyExit(target.mode, code, prefix.toString("utf8")));
        exit.resolve(this.status);
        resolve(this.status);
      });
    });
  }

  write(frame: Uint8Array): Promise<void> {
    return new Promise((resolve, reject) => {
      this.child.stdin.write(frame, (error) => error ? reject(stdinWriteError(error)) : resolve());
    });
  }

  async releaseBeforeHandoff(ms: number): Promise<boolean> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await this.terminate();
      return await Promise.race([this.confirmStopped(controller.signal),
        new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), ms); })]);
    } catch { return false; }
    finally { controller.abort(); clearTimeout(timer); }
  }

  endInput(): Promise<void> {
    // The session has already allowed cooperative cancellation. Skip the normal close window.
    if (this.signal.aborted) return Promise.reject(new Error("Machine operation stopped."));
    this.signal.addEventListener("abort", () => { void this.terminate(); }, { once: true });
    return new Promise((resolve, reject) => {
      this.child.stdin.end((error?: Error) => error ? reject(error) : resolve());
    });
  }

  terminate(): Promise<void> {
    if (!this.stopped) {
      this.stopped = true;
      this.child.stdin.destroy();
      if (this.linux) this.linux.stop();
      else if (!this.status && this.child.exitCode === null && this.child.signalCode === null) {
        try { this.child.kill("SIGKILL"); } catch { /* Only close proves release. */ }
      }
    }
    return Promise.resolve();
  }

  async confirmStopped(signal: AbortSignal): Promise<boolean> {
    const [status] = await Promise.all([this.closed, this.linux?.completion]);
    return !signal.aborted && (!!this.linux || status.code !== WINDOWS_MACHINE_OWNER_FAILURE_EXIT);
  }

  cleanupFailure(primary: LocalCliError | Error): LocalCliError {
    return new LocalCliError("cli_cleanup_failed", "Unable to confirm DocWen process cleanup.", {
      cleanupState: "unconfirmed",
      ...(this.linux ? { ownershipState: "linux_supervisor", ...this.linux.diagnostics }
        : windowsMachineOwnerDetails("owner_runtime")),
      ...(primary instanceof LocalCliError ? {
        primaryCode: primary.code, primaryPhase: primary.details.phase, primarySystemCode: primary.details.systemCode,
      } : {}),
    });
  }
}

function windowsOwnerEarlyExit(
  mode: DocWenLaunchTarget["mode"],
  exitCode: number | null,
  stderr: string,
): LocalCliError {
  const createError = /^DOCWEN_OWNER_CREATE_ERROR:(0|[1-9]\d{0,9})\r?\n$/u.exec(stderr);
  const systemError = createError && Number(createError[1]) <= 0xffffffff
    ? { phase: "create_process", systemCode: `WIN32_${createError[1]}` }
    : {};
  if (exitCode === WINDOWS_MACHINE_TARGET_NOT_FOUND_EXIT) {
    return new LocalCliError(
      mode === "automatic" ? "cli_alias_not_found" : "cli_spawn_failed",
      mode === "automatic"
        ? "The DocWen application execution alias is unavailable."
        : "The configured DocWen Machine executable could not be started.",
      { exitCode, mode, ...windowsMachineOwnerDetails("owner_runtime"), ...systemError },
    );
  }
  if (exitCode === WINDOWS_MACHINE_OWNER_FAILURE_EXIT || exitCode === WINDOWS_MACHINE_TARGET_CREATE_FAILED_EXIT) {
    return new LocalCliError(
      "cli_spawn_failed",
      "The Windows Machine lifetime owner failed before the operation completed.",
      { exitCode, mode, ...windowsMachineOwnerDetails("owner_runtime"), ...systemError },
    );
  }
  if (!stderr.split(/\r?\n/u).includes(WINDOWS_MACHINE_OWNER_READY)) {
    return new LocalCliError("cli_incompatible_version", "Windows Machine operations require DocWen 0.23.0 or later with managed stdio support.", {
      exitCode, mode, minimumProductVersion: WINDOWS_MINIMUM_DOCWEN_VERSION, incompatibility: "process_ownership",
    });
  }
  return new LocalCliError("cli_protocol_error", "DocWen exited before the operation completed.", {
    exitCode,
    ownershipState: "windows_job",
  });
}

function stdinWriteError(error: unknown): LocalCliError {
  const systemCode = systemErrorCode(error);
  return new LocalCliError(
    "cli_protocol_error",
    "DocWen Machine Protocol input stream failed.",
    systemCode ? { systemCode } : {},
  );
}

function systemErrorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline; });
  return { promise, resolve, reject };
}
