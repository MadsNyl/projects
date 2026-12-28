# Projects (home repo)

This is the **home repo**. Every project lives in its own folder as an
**independent git repo**; this repo tracks only the shared docs here and ignores
the project folders. Always start sessions from this root, read this file,
then `cd` into the project the conversation is about and follow its own `AGENTS.md`.

## Projects

| Folder        | What it is                                                                                          | Live                        |
| ------------- | --------------------------------------------------------------------------------------------------- | --------------------------- |
| `infra/`      | Alchemy v2 IaC for every project, split by domain then project (`domains/<domain>/<project>.ts`, one stack each): madsnylund.no and snaddr.no. Cloudflare, Railway, Domeneshop. Reads its credentials from `secrets/`. | n/a                     |
| `secrets/`    | Secrets store (Worker + D1) and `sec` CLI. All credentials live here, not on disk.                 | https://secrets.madsnylund.no |
| `vault/`      | Effect UI + effectcn web app and iPhone app (Effect Native, Expo) to manage the secrets store. | https://vault.madsnylund.no |
| `swiss-alps/` | three.js + Vite cartoon map of Swiss ski & hiking spots from Zürich HB, with SBB times and GA prices. | https://alps.madsnylund.no |
| `snaddr/`     | Snaddr: Effect rebuild of the snaddr.no recipe app (repo `MadsNyl/snaddr-modern`, private): Effect HttpApi API built from capabilities, Effect UI + effectcn web app, Expo app; pnpm + Turborepo. Infra in `infra/domains/snaddr.no/`. | https://snaddr.no |
| `devtools/`   | The dev tools I use: landing page (`site/`), my Hammerspoon scripts (`hammerspoon/`) and `install.sh` for any Mac. | https://devtools.madsnylund.no |
| `taste/`      | Open source, self-hosted storage for design references (articles, text, images): `taste` CLI saves pages or components as plain files and prints a file map for agents; server with login, shared folders, sync and MCP; Mac app. | https://taste.madsnylund.no |
| `state-machines/` | One page explaining state machines (XState v6) for fullstack Effect apps; `content.md` built to static HTML, plus Markdown for agents. | https://state-machines.madsnylund.no |

Match the user's wording to a row: "the map", "ski/hiking", "Switzerland", "Alps"
→ `swiss-alps/`; "Snaddr", "recipe(s)", "oppskrifter" → `snaddr/`; "deploy", "DNS", "domain", "Cloudflare", "Railway" → `infra/`; "secrets", "credentials", "sec" → `secrets/`; "vault", "secrets UI/app" → `vault/`; "devtools", "tools I use", "Hammerspoon", "hotkey", "Lua script" → `devtools/`; "taste", "design references", "inspiration" → `taste/`; "state machines", "XState explainer" → `state-machines/`.

## Conventions

- **New project:** `mkdir <name> && cd <name> && git init`, add its own `AGENTS.md`
  (+ `CLAUDE.md` symlink), add a row to the table above, and if it should be
  online add `infra/domains/<domain>/<name>.ts` (see `infra/AGENTS.md`).
- **Hosting:** subdomain `<name>.madsnylund.no` (projects with their own domain get a `infra/domains/<domain>/`). Static/Vite sites → Cloudflare
  Workers (`Cloudflare.Website.Vite`); long-running services/databases → Railway;
  files/assets → R2 (`files.madsnylund.no`).
- **Credentials** live in the secrets store: `sec get <project>/<NAME>`, or
  `sec run -p <project> -- <cmd>`. Never write them to files or chat. Deploy from
  `infra/` with `bun run plan [domain[/project]]` / `bun run deploy [domain[/project]]`.
- **GitHub:** each project is its own repo under `MadsNyl/<folder>` on `main`.
  Projects are **public**; `infra` is **private**. Exception: `snaddr/` is the
  private repo `MadsNyl/snaddr-modern` (`MadsNyl/snaddr` is the old live app). This root repo is `MadsNyl/projects`.
- Tooling: Bun, TypeScript.

## `proj` CLI (home repo tooling)

Lives in `cli/` (tracked here), on PATH as `proj` via `bun link`. Run `proj` for full help.

**Parallel work = one worktree per thread.** Don't run two threads in the same
checkout. Start a thread with:

```sh
proj wt new <project> <branch>   # → .worktrees/<project>/<branch>, deps installed
cd .worktrees/<project>/<branch>  # then follow that project's AGENTS.md as usual
```

- Gitignored local state (`.env*`, `.dev.vars`, infra's `.alchemy/` + `.credentials/`)
  is symlinked from the main checkout, so `bun run deploy` from an infra worktree
  uses the real state. Never deploy from two worktrees at once.
- Dev servers in parallel worktrees: Vite moves to the next free port if 5173 is taken.
- `proj wt ls` shows every worktree's branch state (fresh / open / merged), changes
  and running servers. `proj wt rm` (inside one, or `proj wt rm <project> <branch>`)
  stops its servers, removes it, and deletes the branch if merged.
- `proj cleanup [project]` removes merged worktrees, stops dev servers and removes
  Docker containers started from the home repo. Dirty or in-use worktrees (another
  thread sitting in them) are kept unless `--force`. Use `--dry-run` first; `--all`
  also drops worktrees with no commits and prunes Docker machine-wide.
- New subcommands go in `cli/commands/<name>.ts` and are wired up in `cli/index.ts`.
