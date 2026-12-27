import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { die } from "./sh";

/** Home repo root (cli/lib/ → root), resolved through the `bun link` symlink. */
export const ROOT = resolve(realpathSync(import.meta.dir), "../..");
/** Managed worktrees live at .worktrees/<project>/<branch-with-dashes>. */
export const WORKTREES = join(ROOT, ".worktrees");

/** Every top-level folder that is its own git repo. */
export function projects(): string[] {
  return readdirSync(ROOT)
    .filter((d) => !d.startsWith(".") && statSync(join(ROOT, d)).isDirectory() && existsSync(join(ROOT, d, ".git")))
    .sort();
}

export const projectDir = (name: string) => join(ROOT, name);

/** The project the current directory belongs to (main checkout or managed worktree). */
export function projectFromCwd(cwd = process.cwd()): string | undefined {
  const rel = relative(ROOT, realpathSync(cwd));
  if (rel.startsWith("..")) return;
  const parts = rel.split(sep);
  const name = parts[0] === ".worktrees" ? parts[1] : parts[0];
  return name && projects().includes(name) ? name : undefined;
}

export function requireProject(name: string | undefined): string {
  const all = projects();
  if (!name) {
    const inferred = projectFromCwd();
    if (inferred) return inferred;
    die(`no project given and not inside one. Projects: ${all.join(", ")}`);
  }
  if (!all.includes(name)) die(`unknown project "${name}". Projects: ${all.join(", ")}`);
  return name;
}

export const isUnder = (path: string, dir: string) => path === dir || path.startsWith(dir + sep);
