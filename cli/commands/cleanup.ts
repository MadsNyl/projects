import { parseArgs } from "node:util";
import * as g from "../lib/git";
import * as docker from "../lib/docker";
import { servers, kill } from "../lib/proc";
import { ROOT, projectDir, projects, requireProject } from "../lib/projects";
import { c, table } from "../lib/sh";
import { remove } from "./wt";

const AREAS = ["worktrees", "servers", "containers"] as const;

export const help = `proj cleanup — tidy up after parallel work

  proj cleanup [project] [--dry-run] [--all] [--force] [--only ${AREAS.join(",")}]

  worktrees   Removes managed worktrees whose branch is merged (incl. squash-merged
              PRs / deleted remote branches), plus stale worktree entries.
              --all also removes worktrees with no commits yet.
              Dirty or in-use worktrees are kept unless --force.
  servers     Stops dev servers (vite, bun, workerd, expo…) running from anywhere
              in the home repo.
  containers  Removes Docker containers started from the home repo (compose
              projects or bind mounts here). --all also prunes stopped containers,
              dangling images and unused networks machine-wide.

  --dry-run   Show what would happen without changing anything.`;

export async function cleanup(argv: string[]) {
  const { values: o, positionals: p } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean", short: "n" },
      all: { type: "boolean", short: "a" },
      force: { type: "boolean", short: "f" },
      only: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (o.help) return console.log(help);
  const dry = !!o["dry-run"];
  const only = new Set(o.only ? o.only.split(",") : AREAS);
  const scope = p[0] ? [requireProject(p[0])] : projects();
  const scopeDirs = p[0] ? [projectDir(scope[0]!), ...g.worktrees(scope[0]!).map((w) => w.path)] : [ROOT];
  if (dry) console.log(c.dim("dry run — nothing will be changed\n"));

  if (only.has("worktrees")) {
    console.log(c.bold("Worktrees"));
    let touched = 0;
    for (const project of scope) {
      const repo = projectDir(project);
      g.fetch(repo);
      for (const w of g.worktrees(project)) {
        if (!w.managed && !w.prunable) continue;
        const state = w.prunable ? "missing" : w.branch ? g.mergeState(repo, w.branch) : "detached";
        const eligible = state === "missing" || state === "merged" || state === "squashed" || (o.all && state === "fresh");
        if (!eligible) {
          if (state === "open" || state === "fresh") console.log(c.dim(`  kept ${project}:${w.branch} (${state === "fresh" ? "no commits yet" : "unmerged"})`));
          continue;
        }
        touched++;
        if (dry) console.log(`  would remove ${project}:${w.branch ?? w.head.slice(0, 8)} (${state})`);
        else {
          const r = await remove(w, { force: !!o.force, keepBranch: false, quiet: true });
          console.log(`  ${r.removed ? c.green("✓") : c.yellow("•")} ${project}:${w.branch} — ${r.note}`);
        }
      }
      if (!dry) g.git(repo, "worktree", "prune");
    }
    if (!touched) console.log(c.dim("  nothing to remove"));
  }

  if (only.has("servers")) {
    console.log(c.bold("\nDev servers"));
    const found = scopeDirs.flatMap(servers).filter((s, i, a) => a.findIndex((x) => x.pid === s.pid) === i);
    if (!found.length) console.log(c.dim("  none running"));
    else {
      table(found.map((s) => ["  " + s.command, String(s.pid), s.ports.map((n) => `:${n}`).join(" "), g.rel(s.cwd, ROOT)]));
      if (!dry) {
        await kill(found.map((s) => s.pid));
        console.log(`  ${c.green("✓")} stopped ${found.length}`);
      }
    }
  }

  if (only.has("containers")) {
    console.log(c.bold("\nContainers"));
    if (!docker.dockerUp()) console.log(c.dim("  docker not running"));
    else {
      const found = scopeDirs.flatMap(docker.containers).filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i);
      if (!found.length) console.log(c.dim("  none from the home repo"));
      else {
        table(found.map((x) => ["  " + x.name, x.image, x.state, g.rel(x.source, ROOT)]));
        if (!dry) {
          const r = docker.removeContainers(found.map((x) => x.id));
          console.log(r.ok ? `  ${c.green("✓")} removed ${found.length}` : c.red(`  ${r.err}`));
        }
      }
      if (o.all) {
        if (dry) console.log("  would prune stopped containers, dangling images, unused networks");
        else for (const line of docker.prune()) console.log(c.dim(`  ${line}`));
      }
    }
  }
}
