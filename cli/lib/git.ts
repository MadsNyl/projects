import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { projectDir, WORKTREES, isUnder } from "./projects";
import { run, has } from "./sh";

export const git = (repo: string, ...args: string[]) => run(["git", "-C", repo, ...args]);

export type Worktree = {
  project: string;
  path: string;
  branch?: string;
  head: string;
  /** Created by `proj wt new` (lives under .worktrees/). */
  managed: boolean;
  /** Directory is gone; `git worktree prune` will drop it. */
  prunable: boolean;
};

/** Extra worktrees of a project (the main checkout is left out). */
export function worktrees(project: string): Worktree[] {
  const { out } = git(projectDir(project), "worktree", "list", "--porcelain");
  return out
    .split("\n\n")
    .slice(1)
    .map((block) => {
      const line = (k: string) => block.split("\n").find((l) => l.startsWith(k + " "))?.slice(k.length + 1);
      const path = line("worktree")!;
      return {
        project,
        path,
        branch: line("branch")?.replace("refs/heads/", ""),
        head: line("HEAD") ?? "",
        managed: isUnder(path, WORKTREES),
        prunable: block.includes("\nprunable"),
      };
    });
}

export const worktreeDir = (project: string, branch: string) => join(WORKTREES, project, branch.replaceAll("/", "-"));

export function defaultBranch(repo: string): string {
  const { ok, out } = git(repo, "symbolic-ref", "--short", "refs/remotes/origin/HEAD");
  return ok ? out.replace(/^origin\//, "") : "main";
}

export const branchExists = (repo: string, branch: string) =>
  git(repo, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`).ok;

/** Number of uncommitted changes (incl. untracked files). */
export function dirtyCount(path: string): number {
  const { out } = git(path, "status", "--porcelain");
  return out ? out.split("\n").length : 0;
}

/** Remember where a worktree branch started, so "no commits yet" isn't mistaken for "merged". */
export const setBase = (repo: string, branch: string, sha: string) => git(repo, "config", `branch.${branch}.projBase`, sha);
const getBase = (repo: string, branch: string) => git(repo, "config", "--get", `branch.${branch}.projBase`).out || undefined;

export function ahead(repo: string, branch: string): number {
  const base = getBase(repo, branch) ?? defaultBranch(repo);
  return Number(git(repo, "rev-list", "--count", `${base}..${branch}`).out) || 0;
}

/**
 * fresh   – no commits since the worktree was created
 * merged  – branch is contained in main / origin/main
 * squashed – upstream branch deleted, or a merged PR exists (squash/rebase merges)
 * open    – has unmerged work
 */
export type MergeState = "fresh" | "merged" | "squashed" | "open";

export function mergeState(repo: string, branch: string): MergeState {
  const tip = git(repo, "rev-parse", branch).out;
  const base = getBase(repo, branch);
  if (base && tip === base) return "fresh";
  const main = defaultBranch(repo);
  for (const target of [main, `origin/${main}`]) {
    if (git(repo, "merge-base", "--is-ancestor", branch, target).ok) return "merged";
  }
  if (git(repo, "for-each-ref", "--format=%(upstream:track)", `refs/heads/${branch}`).out === "[gone]") return "squashed";
  if (has("gh")) {
    const pr = run(["gh", "pr", "list", "--head", branch, "--state", "merged", "--json", "number", "--jq", "length"], {
      cwd: repo,
      timeout: 10_000,
    });
    if (pr.ok && Number(pr.out) > 0) return "squashed";
  }
  return "open";
}

/** Quietly fetch + prune remote refs so merge detection sees the latest main. */
export const fetch = (repo: string) => run(["git", "-C", repo, "fetch", "--prune", "--quiet", "origin"], { timeout: 20_000 });

/** Ignore a path in every worktree of the repo (a dir pattern like `.alchemy/` doesn't match a symlink). */
export function exclude(repo: string, name: string) {
  const file = join(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir").out, "info", "exclude");
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  if (!lines.includes(`/${name}`)) appendFileSync(file, `${lines.at(-1) === "" || !lines.length ? "" : "\n"}/${name}\n`);
}

export const rel = (path: string, from: string) => relative(from, path) || ".";
