// What the plugins know of the raea beside them, and the only place that does: where it's open, which workspaces there are,
// and what a workspace is made of. raea's own code is never imported or changed, so when it's updated this is what to look
// at, with menu.js.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";

/** What raea keeps for itself on this computer. */
export const HOME = process.env.RAEA_HOME ?? join(homedir(), ".raea"),
  SEEN = join(
    process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"),
    "raea-plugins",
    "workspaces.json",
  );
const read = (file: string): any => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};
/** Where raea was last opened on this computer, as it writes down itself. */
export const opened = (): { url: string; root: string } | undefined =>
  read(join(HOME, "open.json"));

/** Where the programs raea is made of are: itself, its Bun, and FFmpeg. */
export function programs(): string[] {
  const at = (name: string) =>
      (process.env.PATH ?? "")
        .split(delimiter)
        .map((d) => join(d, name))
        .find((f) => existsSync(f)),
    own = at("raea"),
    others = ["bun", "ffmpeg"].map(at).filter((f) => f !== undefined);
  return [
    HOME,
    ...(own ? [dirname(dirname(realpathSync(own)))] : []),
    ...others.map((f) => dirname(realpathSync(f))),
  ];
}
const folders = (d: string) =>
  existsSync(d)
    ? readdirSync(d, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules")
        .map((e) => e.name)
        .sort()
    : [];
const spaces = (root: string) =>
  folders(root).filter((d) => ["space.md", "raea.db"].some((f) => existsSync(join(root, d, f))));
export type Workspace = { root: string; name: string; spaces: string[] };
/** The workspace raea is open on, or each of those in the folder it's open on, and any other it was open on before. */
export function workspaces(): Workspace[] {
  const now = opened()?.root,
    before: string[] = read(SEEN) ?? [],
    here = !now
      ? []
      : spaces(now).length
        ? [now]
        : folders(now)
            .map((d) => join(now, d))
            .filter((d) => spaces(d).length),
    all = [...new Set([...here, ...before])].filter((r) => spaces(r).length);
  if (JSON.stringify(all) !== JSON.stringify(before)) {
    mkdirSync(dirname(SEEN), { recursive: true });
    writeFileSync(SEEN, JSON.stringify(all));
  }
  return all.map((root) => ({ root, name: basename(root), spaces: spaces(root) }));
}
/** The workspace that's looked at in raea: the one it's open on, or of several there the one with this space. */
export function workspaceWith(space?: string): string | undefined {
  const now = opened()?.root,
    here = workspaces().filter((w) => w.root === now || dirname(w.root) === now);
  return (here.find((w) => space && w.spaces.includes(space)) ?? here[0])?.root ?? now;
}
/** The folder of a space that's really one of those, and really where it says. */
export function spaceAt(root: string, space: string): string | undefined {
  if (!workspaces().some((w) => w.root === root && w.spaces.includes(space))) return;
  const at = join(root, space);
  return realpathSync(at) === join(realpathSync(root), space) ? at : undefined;
}

/** Asks the raea that's open for something, as its own page does. */
async function ask(path: string, body?: object): Promise<any> {
  const url = opened()?.url;
  if (!url) throw new Error("raea isn't open");
  const r = await fetch(new URL(path ? `api/${path}` : "api", url), {
      ...(body && {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      }),
      signal: AbortSignal.timeout(20_000),
    }),
    is: any = await r.json();
  if (!r.ok || is?.error) throw new Error(is?.error ?? `raea answered ${r.status}`);
  return is;
}
/** Has raea's window show a space or a project, where it's open on that workspace. */
export async function show(root: string, folder: string) {
  const is = opened();
  if (!is || !existsSync(is.root) || realpathSync(is.root) !== realpathSync(root))
    throw new Error("raea isn't open on this workspace: ask them to open it");
  await ask("show", { at: folder });
}
/** What raea's page calls a space and a project in it, whose folders are called otherwise. */
export async function titles(space: string, project?: string) {
  const { spaces = [] } = await ask(""),
    s = spaces.find((s: any) => s.name === space),
    p = s?.projects?.find((p: any) => p.name === project);
  return { space: s && `${s.title || s.name}`, project: p && `${p.title || p.name}` };
}
export type Question = {
  project: string;
  title: string;
  ask: number;
  text: string;
  why: string;
};
/** What raea's agents wait to be told in a space: each question of `raea ask` nobody has answered. */
export async function waiting(space: string): Promise<Question[]> {
  const { spaces = [] } = await ask(""),
    projects = (spaces.find((s: any) => s.name === space)?.projects ?? []).filter(
      (p: any) => !p.archived,
    ),
    each = await Promise.all(
      projects.map(async (p: any) => {
        const { asks = [] } = await ask(`${encodeURIComponent(space)}/stage`, { project: p.name });
        return asks
          .filter((a: any) => !a.answer)
          .map((a: any) => ({
            project: p.name,
            title: p.title ?? p.name,
            ask: a.id,
            text: `${a.text}`,
            why: `${a.why ?? ""}`,
          }));
      }),
    );
  return each.flat();
}
/** Answers one. When it was the last there was, raea goes on with the work by itself. */
export const say = (space: string, project: string, id: number, text: string) =>
  ask(`${encodeURIComponent(space)}/answer`, { project, args: [`${id}`, text] });
/** Calls when something may have changed in raea: once it's open, and at each thing it tells its own page of. */
export function changes(f: () => void) {
  let soon: ReturnType<typeof setTimeout> | undefined;
  const tell = () => {
    clearTimeout(soon);
    soon = setTimeout(f, 300);
  };
  void (async () => {
    for (;;) {
      try {
        const { body } = await fetch(new URL("api/events", opened()!.url));
        tell();
        for (const r = body!.getReader(); !(await r.read()).done; ) tell();
      } catch {} // it isn't open, or was closed
      await new Promise((r) => setTimeout(r, 3000));
    }
  })();
}
