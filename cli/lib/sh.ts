export type Result = { ok: boolean; out: string; err: string };

/** Run a command synchronously and capture its output. Never throws. */
export function run(cmd: string[], opts: { cwd?: string; timeout?: number } = {}): Result {
  try {
    const p = Bun.spawnSync(cmd, { cwd: opts.cwd, stdout: "pipe", stderr: "pipe", timeout: opts.timeout });
    return { ok: p.exitCode === 0, out: p.stdout.toString().trim(), err: p.stderr.toString().trim() };
  } catch (e) {
    return { ok: false, out: "", err: String(e) };
  }
}

/** Run a command with the terminal attached (for installs etc). */
export function runLive(cmd: string[], cwd?: string): boolean {
  return Bun.spawnSync(cmd, { cwd, stdio: ["inherit", "inherit", "inherit"] }).exitCode === 0;
}

export const has = (bin: string) => run(["which", bin]).ok;

const tty = process.stdout.isTTY;
const paint = (code: number) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
export const c = { dim: paint(2), bold: paint(1), red: paint(31), green: paint(32), yellow: paint(33), cyan: paint(36) };

export function die(msg: string): never {
  console.error(c.red(`error: ${msg}`));
  process.exit(1);
}

/** Print rows as left-aligned columns. */
export function table(rows: string[][]) {
  const strip = (s: string) => s.replace(/\x1b\[\d+m/g, "");
  const widths = rows[0]?.map((_, i) => Math.max(...rows.map((r) => strip(r[i] ?? "").length))) ?? [];
  for (const r of rows) console.log(r.map((cell, i) => cell + " ".repeat(widths[i]! - strip(cell).length)).join("  ").trimEnd());
}
