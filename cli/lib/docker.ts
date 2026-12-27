import { isUnder } from "./projects";
import { has, run } from "./sh";

export type Container = { id: string; name: string; image: string; state: string; source: string };

export const dockerUp = () => has("docker") && run(["docker", "info", "--format", "{{.ServerVersion}}"], { timeout: 5_000 }).ok;

/** Containers started from inside `dir`: compose projects there, or with bind mounts from it. */
export function containers(dir: string): Container[] {
  const ids = run(["docker", "ps", "-aq"], { timeout: 10_000 }).out.split("\n").filter(Boolean);
  if (!ids.length) return [];
  const info: any[] = JSON.parse(run(["docker", "inspect", ...ids], { timeout: 10_000 }).out || "[]");
  return info.flatMap((c) => {
    const composeDir: string | undefined = c.Config?.Labels?.["com.docker.compose.project.working_dir"];
    const mount: string | undefined = (c.Mounts ?? []).map((m: any) => m.Source).find((s: string) => s && isUnder(s, dir));
    const source = composeDir && isUnder(composeDir, dir) ? composeDir : mount;
    if (!source) return [];
    return [{ id: c.Id.slice(0, 12), name: c.Name.replace(/^\//, ""), image: c.Config.Image, state: c.State.Status, source }];
  });
}

/** Stop and remove containers along with their anonymous volumes (named volumes are kept). */
export const removeContainers = (ids: string[]) => run(["docker", "rm", "-f", "-v", ...ids], { timeout: 60_000 });

/** Machine-wide: stopped containers, dangling images, unused networks. */
export function prune(): string[] {
  return [
    ["container", "prune", "-f"],
    ["image", "prune", "-f"],
    ["network", "prune", "-f"],
  ].map((args) => {
    const r = run(["docker", ...args], { timeout: 60_000 });
    return r.out.split("\n").find((l) => l.startsWith("Total")) ?? `${args[0]}: ${r.ok ? "nothing to prune" : r.err}`;
  });
}
