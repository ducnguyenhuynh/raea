// What films ask for. raea's agents can't reach Meshy, so one whose script needs a move nobody has asks for it with
// `raea ask`, as the skill in raea/skills says, and ends there. The question is read here, the moves are made once a person
// says so (or by themselves, up to what a person allows for a month), and the answer sets raea's work going again.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { changes, opened, say, waiting } from "../raea.ts";
import { Refused, signed } from "./auth.ts";
import {
  account,
  after,
  all,
  busy,
  catalogue,
  type Character,
  HOME,
  load,
  type Move,
  move,
  needs,
  put,
  retry,
  save,
} from "./characters.ts";
import { link } from "./links.ts";

const ASKS = /^Nhân vật ([a-z0-9-]+) cần thêm cử động/,
  HEIGHT = 1.5;
export type Want = {
  key: string;
  root: string;
  space: string;
  project: string;
  title: string;
  ask: number;
  /** the character's */
  id: string;
  /** what it still has to be given, with what each is for */
  moves: (Move & { why: string })[];
  /** its bones have to be made too */
  rig: boolean;
  /** asked for by a name Meshy has nothing for */
  unknown: string[];
  yes: boolean;
  wrong?: string;
};
let wants: Want[] = [];
export const wanted = () => wants;

type Purse = { month: string; most: number; spent: number };
const PURSE = join(HOME, "purse.json");
/** What may be spent without asking, in credits a month. Nothing, until somebody says otherwise. */
export function purse(): Purse {
  const month = new Date().toISOString().slice(0, 7);
  let is = { month, most: 0, spent: 0 };
  if (existsSync(PURSE)) is = { ...is, ...JSON.parse(readFileSync(PURSE, "utf8")) };
  return is.month === month ? is : { ...is, month, spent: 0 };
}
export function allow(most: unknown) {
  if (typeof most !== "number" || !Number.isInteger(most) || most < 0 || most > 100_000)
    throw new Refused("số credit là một số nguyên, 0 là luôn hỏi trước");
  mkdirSync(HOME, { recursive: true });
  put(PURSE, JSON.stringify({ ...purse(), most }));
}

const height = (c: Character) => c.rig?.height ?? HEIGHT;
/** Reads one question into what it asks for. What's in it was written by an agent: only names Meshy has count. */
async function read(
  root: string,
  space: string,
  q: Awaited<ReturnType<typeof waiting>>[number],
): Promise<Want | undefined> {
  const c = all().find((c) => c.id === ASKS.exec(q.text)?.[1]);
  if (!c?.model || c.kind === "still") return;
  if (!c.links.some((l) => l.root === root && l.space === space)) return;
  const names = new Map<string, Move>(),
    plain = (s: string) => s.trim().toLowerCase();
  // some names are there twice: the first made is the one meant
  for (const a of [...(await catalogue(c.kind))].sort((a, b) => b.id - a.id))
    names.set(plain(a.name), { id: a.id, name: a.name });
  const lines = q.why
      .split("\n")
      .map((l) => l.replace(/^\s*[-*]\s*/, "").trim())
      .filter(Boolean)
      .slice(0, 20)
      .map((l) => ({ name: l.split(":")[0].trim(), why: l.split(":").slice(1).join(":").trim() })),
    known = lines.flatMap(({ name, why }) => {
      const is = names.get(plain(name));
      return is ? [{ ...is, why: why.slice(0, 200) }] : [];
    }),
    each = [...new Map(known.map((a) => [a.id, a])).values()],
    has = c.moves ?? [],
    miss = each.filter((a) => !has.some((x) => x.id === a.id)),
    { rig, moves } = needs(c, height(c), [...has, ...miss]),
    key = `${root}\n${space}\n${q.project}\n${q.ask}`;
  return {
    key,
    root,
    space,
    project: q.project,
    title: q.title,
    ask: q.ask,
    id: c.id,
    moves: miss.length
      ? moves.map((a) => ({ ...a, why: each.find((x) => x.id === a.id)?.why ?? "" }))
      : [],
    rig: rig && miss.length > 0,
    unknown: lines.filter((l) => !names.has(plain(l.name))).map((l) => l.name.slice(0, 60)),
    yes: !!c.yes?.includes(key),
  };
}

/** Goes on with one that has a yes: makes what's missing, or once that's there puts it in the space and tells raea. */
async function go(w: Want) {
  const c = load(w.id);
  if (busy(c)) return;
  if (w.moves.length) {
    // one that went wrong waits for a person
    if (c.job?.error) return;
    const has = c.moves ?? [],
      more = w.moves.filter((a) => !has.some((x) => x.id === a.id));
    return move(w.id, { height: height(c), moves: [...has, ...more] });
  }
  link(w.id, { root: w.root, space: w.space, on: true });
  await say(
    w.space,
    w.project,
    w.ask,
    `Nhân vật ${w.id} đã có đủ cử động cần thêm. Tên từng clip nằm trong ../characters/characters.md.${w.unknown.length ? ` Không có trong thư viện: ${w.unknown.join(", ")}. Dùng cái gần nhất.` : ""}`,
  );
  c.yes = c.yes?.filter((k) => k !== w.key);
  save(c);
  wants = wants.filter((x) => x !== w);
}
async function look() {
  const root = opened()?.root,
    spaces = [
      ...new Set(
        all()
          .flatMap((c) => (c.model ? c.links.filter((l) => l.root === root) : []))
          .map((l) => l.space),
      ),
    ],
    found: Want[] = [];
  if (root && signed())
    for (const space of spaces)
      for (const q of await waiting(space)) {
        const w = await read(root, space, q);
        if (w) found.push({ ...w, wrong: wants.find((x) => x.key === w.key)?.wrong });
      }
  wants = found;
  for (const w of wants) {
    try {
      if (!w.yes) {
        const p = purse();
        if (!p.most || w.unknown.length || load(w.id).job?.error || busy(load(w.id))) continue;
        const { prices, balance } = await account(),
          cost = (w.rig ? prices.rig : 0) + prices.move * w.moves.length;
        if (p.spent + cost > p.most || cost > balance) continue;
        put(PURSE, JSON.stringify({ ...p, spent: p.spent + cost }));
        agree(w);
      }
      await go(w);
      w.wrong = undefined;
    } catch (e: any) {
      if (!(e instanceof Refused)) console.error(e);
      w.wrong = e.message;
    }
  }
}
function agree(w: Want) {
  const c = load(w.id);
  c.yes = [...new Set([...(c.yes ?? []), w.key])];
  save(c);
  w.yes = true;
}
let looking: Promise<void> | undefined,
  again = false;
/** Looks at everything once more, one look at a time. */
export function check(): Promise<void> {
  if (looking) {
    again = true;
    return looking;
  }
  looking = look()
    .catch((e) => console.error(`couldn't see what raea asks: ${e.message}`))
    .finally(() => {
      looking = undefined;
      if (again) {
        again = false;
        void check();
      }
    });
  return looking;
}
const find = (key: unknown) => {
  const w = wants.find((w) => w.key === key);
  if (!w) throw new Refused("phim không còn đợi cái này nữa");
  return w;
};
export function yes(which: unknown) {
  const w = find(which),
    c = load(w.id);
  agree(w);
  if (c.job?.error && c.job.does === "move" && !c.job.over) retry(w.id);
  else if (c.job?.error) {
    c.job = undefined;
    save(c);
  }
  void check();
}
export async function no(which: unknown) {
  const w = find(which);
  if (w.yes) throw new Refused("đang làm rồi, đợi xong đã");
  await say(w.space, w.project, w.ask, "Không làm thêm. Dùng những cử động đang có.");
  wants = wants.filter((x) => x !== w);
}
export function start() {
  after.add(() => void check());
  changes(() => void check());
}
