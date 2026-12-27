import { existsSync, rmdirSync, symlinkSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import * as g from "../lib/git";
import { servers, occupants, kill } from "../lib/proc";
import { ROOT, projectDir, projects, requireProject, isUnder, WORKTREES } from "../lib/projects";
import { c, die, runLive, table } from "../lib/sh";

/** Gitignored local state shared with the main checkout via symlink (e.g. infra's Alchemy state). */
const SHARED = [".env", ".env.local", ".dev.vars", ".alchemy", ".credentials"];

export const help = `proj wt — git worktrees, one per parallel thread of work

  proj wt new <project> <branch> [--base <ref>] [--no-install]
      Create .worktrees/<project>/<branch> on a new (or existing) branch,
      symlink local state (${SHARED.join(", ")}) and install deps (bun, or pnpm if pnpm-lock.yaml).
  proj wt ls [project]               List worktrees with status
  proj wt path [project] <branch>    Print a worktree's path (cd "$(proj wt path vault foo)")
  proj wt rm [project] [branch] [--force] [--keep-branch]
      Stop its dev servers, remove the worktree, delete the branch if merged.
      With no branch, removes the worktree you are standing in.`;

export async function wt(argv: string[]) {
  const [sub, ...rest] = argv;
  const { values: o, positionals: p } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      base: { type: "string" },
      "no-install": { type: "boolean" },
      force: { type: "boolean", short: "f" },
      "keep-branch": { type: "boolean" },
    },
  });
  switch (sub) {
    case "new":
      return create(requireProject(p[0]), p[1] ?? die("usage: proj wt new <project> <branch>"), o.base, !o["no-install"]);
    case "ls":
    case "list":
      return list(p[0] ? [requireProject(p[0])] : projects());
    case "path":
      return console.log(find(...target(p)).path);
    case "rm":
    case "remove":
      return remove(find(...target(p)), { force: !!o.force, keepBranch: !!o["keep-branch"] });
    default:
      console.log(help);
  }
}

/** `[project] <branch>` → [project, branch]; with no args, the worktree we're standing in. */
function target(p: string[]): [string, string] {
  if (p.length >= 2) return [requireProject(p[0]), p[1]!];
  const project = requireProject(undefined);
  if (p[0]) return [project, p[0]];
  const here = g.worktrees(project).find((w) => isUnder(process.cwd(), w.path));
  if (!here?.branch) die("not inside a worktree; pass [project] <branch>");
  return [project, here.branch];
}

function find(project: string, branch: string): g.Worktree {
  const all = g.worktrees(project);
  return (
    all.find((w) => w.branch === branch) ??
    all.find((w) => w.path === g.worktreeDir(project, branch)) ??
    die(`no worktree for ${project}:${branch}. Run: proj wt ls ${project}`)
  );
}

async function create(project: string, branch: string, base: string | undefined, install: boolean) {
  const repo = projectDir(project);
  const dir = g.worktreeDir(project, branch);
  if (existsSync(dir)) die(`${dir} already exists`);

  if (g.branchExists(repo, branch)) {
    const r = g.git(repo, "worktree", "add", dir, branch);
    if (!r.ok) die(r.err);
  } else {
    const from = base ?? g.defaultBranch(repo);
    const r = g.git(repo, "worktree", "add", "-b", branch, dir, from);
    if (!r.ok) die(r.err);
    g.setBase(repo, branch, g.git(repo, "rev-parse", from).out);
  }

  for (const name of SHARED) {
    if (existsSync(join(repo, name)) && !existsSync(join(dir, name))) {
      symlinkSync(join(repo, name), join(dir, name));
      g.exclude(repo, name);
      console.log(c.dim(`linked ${name}`));
    }
  }
  if (install && existsSync(join(dir, "package.json"))) {
    // Bun by default; pnpm projects (e.g. snaddr) keep their own lockfile.
    runLive(existsSync(join(dir, "pnpm-lock.yaml")) ? ["pnpm", "install", "--frozen-lockfile"] : ["bun", "install"], dir);
  }

  console.log(`\n${c.green("✓")} ${project}:${c.bold(branch)} → ${dir}\n  cd ${dir}`);
}

function list(names: string[]) {
  const rows = [["PROJECT", "BRANCH", "STATE", "CHANGES", "SERVERS", "PATH"].map(c.dim)];
  for (const project of names) {
    const repo = projectDir(project);
    for (const w of g.worktrees(project)) {
      if (w.prunable) {
        rows.push([project, w.branch ?? "-", c.red("missing"), "", "", g.rel(w.path, ROOT)]);
        continue;
      }
      const state = w.branch ? g.mergeState(repo, w.branch) : "detached";
      const dirty = g.dirtyCount(w.path);
      const ahead = w.branch ? g.ahead(repo, w.branch) : 0;
      const ports = servers(w.path).flatMap((s) => s.ports);
      rows.push([
        project,
        w.branch ?? c.dim(w.head.slice(0, 8)),
        state === "open" ? c.cyan(state) : state === "fresh" ? state : c.green(state),
        [ahead && `${ahead} commit${ahead > 1 ? "s" : ""}`, dirty && c.yellow(`${dirty} dirty`)].filter(Boolean).join(", "),
        ports.map((n) => `:${n}`).join(" "),
        g.rel(w.path, ROOT) + (w.managed ? "" : c.dim(" (external)")),
      ]);
    }
  }
  if (rows.length === 1) return console.log(c.dim("no worktrees. Create one: proj wt new <project> <branch>"));
  table(rows);
}

/** Remove one worktree. Returns a short description of what happened, or a reason it was kept. */
export async function remove(
  w: g.Worktree,
  opts: { force: boolean; keepBranch: boolean; quiet?: boolean },
): Promise<{ removed: boolean; note: string }> {
  const repo = projectDir(w.project);
  const say = (s: string) => opts.quiet || console.log(s);

  if (!w.prunable) {
    const dirty = g.dirtyCount(w.path);
    if (dirty && !opts.force) return keep(`${dirty} uncommitted change(s); commit them or pass --force`);
    const busy = occupants(w.path).filter((p) => !servers(w.path).some((s) => s.pid === p.pid));
    if (busy.length && !opts.force)
      return keep(`in use by ${[...new Set(busy.map((p) => p.command))].join(", ")} (another thread?); pass --force`);

    const srv = servers(w.path);
    if (srv.length) {
      await kill(srv.map((s) => s.pid));
      say(c.dim(`stopped ${srv.map((s) => `${s.command}:${s.ports.join(",")}`).join(" ")}`));
    }
  }

  const r = g.git(repo, "worktree", "remove", ...(opts.force || w.prunable ? ["--force"] : []), w.path);
  if (!r.ok && !w.prunable) return keep(r.err);
  g.git(repo, "worktree", "prune");
  cleanEmptyDirs(dirname(w.path));

  let note = "worktree removed";
  if (w.branch && !opts.keepBranch) {
    const state = g.mergeState(repo, w.branch);
    if (state === "open") note += `, kept unmerged branch ${w.branch}`;
    else {
      g.git(repo, "branch", "-D", w.branch);
      note += `, deleted ${state} branch`;
    }
  }
  say(`${c.green("✓")} ${w.project}:${w.branch ?? w.head.slice(0, 8)} — ${note}`);
  return { removed: true, note };

  function keep(reason: string) {
    say(`${c.yellow("•")} kept ${w.project}:${w.branch} — ${reason}`);
    return { removed: false, note: reason };
  }
}

function cleanEmptyDirs(dir: string) {
  while (isUnder(dir, WORKTREES) && existsSync(dir) && readdirSync(dir).length === 0) {
    rmdirSync(dir);
    if (dir === WORKTREES) break;
    dir = dirname(dir);
  }
}
