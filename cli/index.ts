#!/usr/bin/env bun
import { cleanup, help as cleanupHelp } from "./commands/cleanup";
import { wt, help as wtHelp } from "./commands/wt";
import { projects } from "./lib/projects";

const help = `proj — home repo CLI (~/Documents/Projects)

  proj ls              List projects
  proj wt …            Git worktrees for parallel work
  proj cleanup …       Remove merged worktrees, stop dev servers, remove containers

${wtHelp}

${cleanupHelp}`;

const [cmd, ...rest] = process.argv.slice(2);
switch (cmd) {
  case "ls":
    console.log(projects().join("\n"));
    break;
  case "wt":
  case "worktree":
    await wt(rest);
    break;
  case "cleanup":
  case "clean":
    await cleanup(rest);
    break;
  default:
    console.log(help);
}
