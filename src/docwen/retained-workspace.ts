import { lstatSync, realpathSync } from "node:fs";
import { readdir, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { afterRelease, retained } from "./machine-recovery";
import { operationWarning, recordFailureWarning } from "./operation-outcome";
import { samePath } from "./output-integrity";

function identity(path: string, directory: boolean) {
  const stat = lstatSync(path, { bigint: true });
  if (stat.isSymbolicLink() || !samePath(realpathSync(path), path)
    || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== BigInt(1))) {
    throw new Error("Workspace entry changed.");
  }
  const id = [stat.dev, stat.ino, stat.birthtimeNs];
  if (!directory) id.push(stat.size, stat.ctimeNs, stat.mtimeNs);
  return id.join(":");
}

// Build a bounded private inventory while waiting. Never traverse links or
// recursively remove a path that an earlier operation merely used to own.
async function inventory(root: string, rootId: string) {
  const entries = new Map<string, { directory: boolean; id: string }>();
  async function visit(path: string, directory: boolean, depth: number): Promise<void> {
    if (depth > 64 || entries.size >= 8192) throw new Error("Workspace inventory exceeded its limit.");
    const id = identity(path, directory);
    if (path === root && id !== rootId) throw new Error("Workspace was replaced.");
    entries.set(path, { directory, id });
    if (directory) {
      for (const child of await readdir(path, { withFileTypes: true })) {
        await visit(join(path, child.name), child.isDirectory(), depth + 1);
      }
    }
  }
  await visit(root, true, 0);
  return entries;
}

export function guardWorkspace(root: string, code: "task_cleanup_failed" | "input_cleanup_failed") {
  const rootId = identity(root, true);
  const retain = (error: unknown): boolean => {
    if (!retained(error)) return false;
    const warn = (cause: unknown) => {
      recordFailureWarning(error, operationWarning(code, cause));
      console.warn("[DocWen Assistant] Isolated workspace retained because cleanup could not be verified.");
    };
    const original = inventory(root, rootId).catch(warn);
    afterRelease(error, () => {
      void original.then(async entries => {
        if (!entries) return;
        const current = await inventory(root, rootId);
        if (current.size !== entries.size) throw new Error("Workspace contents changed.");
        for (const [path, item] of entries) {
          if (current.get(path)?.id !== item.id || current.get(path)?.directory !== item.directory) {
            throw new Error("Workspace entry was replaced.");
          }
        }
        for (const [path, item] of [...entries].reverse()) {
          if (identity(root, true) !== rootId || identity(path, item.directory) !== item.id) {
            throw new Error("Workspace entry changed during release.");
          }
          if (item.directory) await rmdir(path);
          else await rm(path);
        }
      }).catch(warn);
    });
    return true;
  };
  const remove = async () => {
    if (identity(root, true) !== rootId) throw new Error("Workspace was replaced.");
    await rm(root, { recursive: true, force: true });
  };
  return { retain, remove };
}
