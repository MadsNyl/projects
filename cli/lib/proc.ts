import { isUnder } from "./projects";
import { run } from "./sh";

export type Proc = { pid: number; command: string; cwd: string; ports: number[] };

/** Commands that count as dev servers. Anything else (editors, agents, apps) is never killed. */
const SERVER = /^(node|bun|bunx|deno|vite|esbuild|workerd|wrangler|miniflare|python[\d.]*|ruby|php|java|go|cargo|expo|metro|npm|npx|pnpm|yarn)$/i;

/** Parse `lsof -F pcn` output into per-pid records. */
function lsof(args: string[]): Map<number, { command: string; names: string[] }> {
  const procs = new Map<number, { command: string; names: string[] }>();
  let cur: { command: string; names: string[] } | undefined;
  for (const line of run(["lsof", "+c", "0", "-nP", ...args, "-Fpcn"]).out.split("\n")) {
    const [tag, value] = [line[0], line.slice(1)];
    if (tag === "p") procs.set(Number(value), (cur = { command: "", names: [] }));
    else if (tag === "c" && cur) cur.command = value;
    else if (tag === "n" && cur) cur.names.push(value);
  }
  return procs;
}

/** Working directory of every process we can see. */
function cwds(): Map<number, { command: string; cwd: string }> {
  const out = new Map<number, { command: string; cwd: string }>();
  for (const [pid, p] of lsof(["-a", "-d", "cwd"])) if (p.names[0]) out.set(pid, { command: p.command, cwd: p.names[0] });
  return out;
}

/** This process and its parents (the shell/agent that ran us) — never touched. */
function self(): Set<number> {
  const pids = new Set<number>();
  for (let pid = process.pid; pid > 1 && !pids.has(pid); ) {
    pids.add(pid);
    pid = Number(run(["ps", "-o", "ppid=", "-p", String(pid)]).out) || 0;
  }
  return pids;
}

/** Dev servers listening on TCP whose working directory is inside `dir`. */
export function servers(dir: string): Proc[] {
  const where = cwds();
  const mine = self();
  const found: Proc[] = [];
  for (const [pid, p] of lsof(["-iTCP", "-sTCP:LISTEN"])) {
    const cwd = where.get(pid)?.cwd;
    if (!cwd || mine.has(pid) || !isUnder(cwd, dir) || !SERVER.test(p.command)) continue;
    const ports = [...new Set(p.names.map((n) => Number(n.split(":").pop())).filter(Boolean))].sort((a, b) => a - b);
    found.push({ pid, command: p.command, cwd, ports });
  }
  return found;
}

/** Any process (shell, agent, editor…) sitting inside `dir`, excluding ourselves. */
export function occupants(dir: string): Proc[] {
  const mine = self();
  return [...cwds()]
    .filter(([pid, p]) => !mine.has(pid) && isUnder(p.cwd, dir))
    .map(([pid, p]) => ({ pid, command: p.command, cwd: p.cwd, ports: [] }));
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** SIGTERM, give it 3s, then SIGKILL. */
export async function kill(pids: number[]) {
  for (const pid of pids) if (alive(pid)) process.kill(pid, "SIGTERM");
  for (let i = 0; i < 30 && pids.some(alive); i++) await Bun.sleep(100);
  for (const pid of pids) if (alive(pid)) process.kill(pid, "SIGKILL");
}
