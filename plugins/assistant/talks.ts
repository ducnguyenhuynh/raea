// Conversations with the assistant: what was said and done in each, kept on this computer, and told to whoever's looking
// as it comes.
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Refused } from "../http.ts";

export const HOME = join(
  process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"),
  "raea-assistant",
);
/** What was on somebody's screen when they said something. */
export type Seen = {
  space?: string;
  project?: string;
  /** what raea's page calls it */
  title?: string;
  file?: string;
  time?: number;
};
export type Choice = { name: string; about?: string };
export type Item =
  | { kind: "me"; text: string; seen?: Seen; pictures?: string[] }
  /** `live` while it's still being written */
  | { kind: "it"; text: string; live?: true }
  | { kind: "did"; id: string; text: string; state: "now" | "done" | "failed"; picture?: string }
  /** waits until there's an answer; "" is that nobody gave one */
  | { kind: "ask"; id: string; text: string; about?: string; choices: Choice[]; answer?: string }
  /** why it stopped before it was done */
  | { kind: "end"; text: string };
export type Talk = {
  id: string;
  /** the workspace it's about */
  root: string;
  title: string;
  when: number;
  /** what Claude knows it by */
  session?: string;
  items: Item[];
};
/** What's new: the nth thing in it, or whether it's still being worked on. */
export type News = { n: number; item: Item } | { going: boolean };
type Tell = (is: News) => void;

const watching = new Map<string, Set<Tell>>(),
  file = (id: string) => join(HOME, `${id}.json`);
let talks: Map<string, Talk> | undefined;
/** All of them. One that was going when the portal stopped isn't any more. */
function all() {
  if (talks) return talks;
  talks = new Map();
  for (const f of existsSync(HOME) ? readdirSync(HOME) : [])
    if (/^[a-z0-9-]+\.json$/.test(f))
      try {
        const t: Talk = JSON.parse(readFileSync(join(HOME, f), "utf8"));
        if (over(t)) t.items.push({ kind: "end", text: "Dừng giữa chừng vì raea đã tắt." });
        talks.set(t.id, t);
      } catch {} // half of one, from a computer that lost its power
  return talks;
}
/** Leaves nothing looking as if it's still being done. Says whether anything was. */
export function over(t: Talk): boolean {
  let was = false;
  t.items.forEach((i, n) => {
    if (i.kind === "did" && i.state === "now") t.items[n] = { ...i, state: "failed" };
    else if (i.kind === "ask" && i.answer === undefined) t.items[n] = { ...i, answer: "" };
    else if (i.kind === "it" && i.live) t.items[n] = { kind: "it", text: i.text };
    else return;
    was = true;
    tell(t, { n, item: t.items[n] });
  });
  return was;
}
export const list = (root?: string) =>
  [...all().values()].filter((t) => t.root === root).sort((a, b) => b.when - a.when);
export function load(id: string): Talk {
  const t = all().get(id);
  if (!t) throw new Refused("không có cuộc trò chuyện nào như vậy");
  return t;
}
export function begin(root: string, text: string): Talk {
  const line = text.trim().split("\n")[0],
    t: Talk = {
      id: `${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString("hex")}`,
      root,
      title: line.length > 60 ? `${line.slice(0, 60).replace(/\s+\S*$/, "")}…` : line || "Hình",
      when: Date.now(),
      items: [],
    };
  all().set(t.id, t);
  return t;
}
export function save(t: Talk) {
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  writeFileSync(`${file(t.id)}.new`, JSON.stringify(t));
  renameSync(`${file(t.id)}.new`, file(t.id));
}
/** Puts a thing in it, or something else in the place of the nth. What's still being written isn't kept yet. */
export function put(t: Talk, item: Item, n = t.items.length): number {
  t.items[n] = item;
  if (!(item.kind === "it" && item.live)) {
    t.when = Date.now();
    save(t);
  }
  tell(t, { n, item });
  return n;
}
export function tell(t: Talk, is: News) {
  for (const f of watching.get(t.id) ?? []) f(is);
}
export function watch(id: string, f: Tell): () => void {
  const of = watching.get(id) ?? new Set();
  watching.set(id, of.add(f));
  return () => void of.delete(f);
}
/** Keeps a picture of it, and says what it's called. */
export function picture(t: Talk, data: string, type: string): string {
  const dir = join(HOME, "pictures", t.id),
    kind = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[type];
  if (!kind) throw new Refused("chỉ nhận hình PNG, JPG hoặc WebP");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `${readdirSync(dir).length + 1}.${kind}`;
  writeFileSync(join(dir, name), Buffer.from(data, "base64"));
  return name;
}
/** Puts one by, where it can be had back from. */
export function remove(id: string) {
  const t = load(id),
    by = join(HOME, ".trash");
  mkdirSync(by, { recursive: true, mode: 0o700 });
  if (existsSync(file(id))) renameSync(file(id), join(by, `${id}.json`));
  if (existsSync(join(HOME, "pictures", id))) renameSync(join(HOME, "pictures", id), join(by, id));
  all().delete(t.id);
}
