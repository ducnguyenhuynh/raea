// The characters somebody has designed, each a folder with its pictures, its model and what's known of it, and what's done
// to one: a picture is drawn, a model made of it, bones and moves given to that. Meshy charges for each of these, so what's
// asked of it is written down before it's sent, with the request_id it goes by: asked again with the same one, it answers
// with the task there is and charges nothing.
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Refused, safe, SERVER } from "./auth.ts";
import { inside, joined, Unlike } from "./glb.ts";
import { connect, Declined, type Meshy } from "./mcp.ts";

export const HOME =
  process.env.RAEA_CHARACTERS ??
  join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "raea-meshy");
/** How long Meshy itself says to wait for a task. */
const LONGEST = 60 * 60_000,
  /** Meshy gives bones to at most 380,000 triangles, and its newest models can have more. */
  FACES = 100_000,
  PICTURE = 20_000_000,
  /** Meshy makes this many moves at a time */
  MOVES = 10;
export const KINDS = ["biped", "quadruped", "still"] as const;
export type Kind = (typeof KINDS)[number];
export type Move = { id: number; name: string };
type Does = "draw" | "model" | "rig" | "move";
type Step = {
  /** what was asked for, to know it by */
  of: Record<string, unknown>;
  args: Record<string, unknown>;
  request: string;
  task?: string;
};
type Job = {
  does: Does;
  given: any;
  steps: Record<string, Step>;
  says: string;
  progress: number;
  error?: string;
  /** going on with it would cost more than was said: it has to be asked for again */
  over?: boolean;
};
export type Character = {
  id: string;
  name: string;
  kind: Kind;
  made: string;
  /** what's told of it, newest last */
  pictures: { file: string; words?: string }[];
  /** `version` is new each time the file is */
  model?: {
    task: string;
    picture: string;
    version: string;
    clips: { name: string; seconds: number }[];
    triangles: number;
    joints?: string[];
    /** the rigging whose bones it has, where it was given them by themselves */
    bones?: string;
  };
  rig?: { of: string; height: number; task: string; fingers?: boolean };
  moves?: Move[];
  /** Meshy gave its new moves other bones than it had, so another one means making them all again */
  whole?: boolean;
  /** what films asked for and a person said yes to, by what each goes by */
  yes?: string[];
  job?: Job;
  /** the spaces it's in, and which version of it each has */
  links: { root: string; space: string; version: string }[];
};

/** What a picture is told beside somebody's own words, so that what's made of it can stand and move. */
const POSE: Record<Kind, string> = {
  biped:
    "One single character, whole body from head to feet, front view, standing in a T-pose with both arms (or wings) held straight out to the sides and the legs apart, nothing in its hands. Plain light grey background, soft even studio light, no text.",
  quadruped:
    "One single animal, whole body, seen from the front and slightly to the side, standing still on all four legs. Plain light grey background, soft even studio light, no text.",
  still:
    "One single object, whole and unobstructed, seen from the front and slightly to the side. Plain light grey background, soft even studio light, no text.",
};

export const folder = (id: string) => {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new Refused("không có nhân vật nào như vậy");
  return join(HOME, id);
};
export function put(file: string, what: string | Uint8Array) {
  const half = `${file}.${randomUUID().slice(0, 8)}.part`;
  writeFileSync(half, what);
  renameSync(half, file);
}
/** The ones that were asked for, each of them once: a job and a person may be changing the same one. */
const open = new Map<string, Character>();
export function load(id: string): Character {
  const file = join(folder(id), "character.json"),
    c = open.get(id);
  if (c) return c;
  if (!existsSync(file)) throw new Refused("không có nhân vật nào như vậy");
  open.set(id, JSON.parse(readFileSync(file, "utf8")));
  return open.get(id)!;
}
export const save = (c: Character) =>
  put(join(folder(c.id), "character.json"), JSON.stringify(c, null, 2));
export const all = (): Character[] =>
  !existsSync(HOME)
    ? []
    : readdirSync(HOME)
        .filter((d) => existsSync(join(HOME, d, "character.json")))
        .map(load)
        .sort((a, b) => b.made.localeCompare(a.made));

export function create(name: string, kind: Kind): Character {
  name = `${name ?? ""}`.trim().slice(0, 80);
  if (!name) throw new Refused("nhân vật cần có tên");
  if (!KINDS.includes(kind)) throw new Refused("không rõ đây là loại nhân vật nào");
  const plain =
    name
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/đ/gi, "d")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "nhan-vat";
  let id = plain;
  for (let n = 2; existsSync(join(HOME, id)); n++) id = `${plain}-${n}`;
  mkdirSync(folder(id), { recursive: true });
  const c: Character = { id, name, kind, made: new Date().toISOString(), pictures: [], links: [] };
  open.set(id, c);
  save(c);
  return c;
}
/** Puts one away, where it can still be had back from by hand. */
export function remove(id: string) {
  const c = load(id);
  if (busy(c)) throw new Refused("nhân vật này đang được làm, đợi xong đã");
  mkdirSync(join(HOME, ".trash"), { recursive: true });
  renameSync(folder(id), join(HOME, ".trash", `${id}-${Date.now()}`));
  open.delete(id);
}

/** A picture's kind by what's in it, whatever it's called. */
function picture(b: Uint8Array): "png" | "jpg" | "webp" {
  const head = Buffer.from(b.subarray(0, 12)).toString("latin1");
  if (head.startsWith("\x89PNG")) return "png";
  if (head.startsWith("\xff\xd8\xff")) return "jpg";
  if (head.startsWith("RIFF") && head.endsWith("WEBP")) return "webp";
  throw new Refused("chỉ nhận hình PNG, JPG hoặc WebP");
}
export function addPicture(c: Character, b: Uint8Array, words?: string) {
  if (b.length > PICTURE) throw new Refused("hình lớn hơn 20 MB, Meshy không nhận");
  const file = `${c.pictures.length + 1}.${picture(b)}`;
  put(join(folder(c.id), file), b);
  c.pictures.push({ file, words });
}

let meshy: Promise<Meshy> | undefined;
/** The connection there is. One that failed isn't kept. */
export const on = (): Promise<Meshy> =>
  (meshy ??= connect().catch((e) => {
    meshy = undefined;
    throw e;
  }));
export const off = () => {
  meshy = undefined;
};

/** What each thing costs, in credits: as Meshy says today, or as its price list did in December 2026 where it doesn't. */
export async function account() {
  const m = await on(),
    { balance, prices: p = {}, other_prices: q = {} } = await m.call("get_balance"),
    one = (name: string, or: number) =>
      [p[name], q[name]].find((n) => typeof n === "number") ?? (or as number);
  return {
    balance: balance as number,
    prices: {
      draw: one("text_to_image", 9),
      redraw: one("image_to_image", 9),
      model: one("image_to_3d", 30),
      rig: one("rig_model", 5),
      move: one("animate_model", 3),
    },
  };
}
export async function library(search: string, kind: Kind) {
  const m = await on(),
    { animations } = await m.call("list_animations", {
      limit: 200,
      rig_type: kind,
      ...(search && { search: search.slice(0, 60) }),
    });
  return (animations ?? [])
    .filter((a: any) => (a.rig_type ?? "biped") === kind)
    .map((a: any) => ({ id: a.action_id, name: a.name, group: a.category, look: a.preview_url }));
}

/** Every move there is for a kind, by name. It's long and seldom changes, so it's kept for a month. */
export async function catalogue(kind: Kind): Promise<(Move & { group: string })[]> {
  const file = join(HOME, `moves-${kind}.json`);
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < 30 * 86_400_000)
    return JSON.parse(readFileSync(file, "utf8"));
  const m = await on(),
    got = new Map<number, any>(),
    asked = new Set<string>();
  // at most 200 come at a time, so the rest is had by its categories
  const some = async (of: { category?: string; sub_category?: string }) => {
    const key = JSON.stringify(of);
    if (asked.has(key)) return;
    asked.add(key);
    const { animations = [], total = 0 } = await m.call("list_animations", {
      limit: 200,
      rig_type: kind,
      ...of,
    });
    for (const a of animations) got.set(a.action_id, a);
    if (animations.length >= total || of.sub_category) return;
    for (let n = -1; n !== got.size; ) {
      n = got.size;
      for (const a of [...got.values()])
        if (!of.category) await some({ category: a.category });
        else if (a.category === of.category)
          await some({ category: a.category, sub_category: a.sub_category });
    }
  };
  await some({});
  const list = [...got.values()]
    .map((a) => ({
      id: a.action_id,
      name: a.name,
      group: [a.category, a.sub_category].filter(Boolean).join(", "),
    }))
    .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  mkdirSync(HOME, { recursive: true });
  put(file, JSON.stringify(list));
  return list;
}

/** The characters something's being done to in this process. */
const running = new Set<string>();
export const busy = (c: Character) => running.has(c.id);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function had(url: string): Promise<Uint8Array> {
  const u = new URL(safe(url)),
    test = new URL(SERVER).hostname === "127.0.0.1" && u.hostname === "127.0.0.1";
  if (!test && !/\.meshy\.(ai|cn)$/.test(u.hostname))
    throw new Refused(`link file ở ${u.hostname}, không phải của Meshy, nên không tải`);
  const r = await fetch(u, { signal: AbortSignal.timeout(300_000) });
  if (!r.ok) throw new Error(`không tải được file từ Meshy (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
}

/** Runs what a job still has to do, and writes down each part of the way. */
async function run(c: Character) {
  const m = await on(),
    job = c.job!,
    tell = (says: string, progress = 0) => {
      Object.assign(job, { says, progress });
      save(c);
    };
  /** One thing asked of Meshy, waited for. `args` is only made if it wasn't asked before. */
  async function step(
    key: string,
    says: string,
    tool: string,
    of: Record<string, unknown>,
    args: () => Promise<Record<string, unknown>> = async () => of,
  ): Promise<any> {
    tell(says);
    let s = job.steps[key];
    if (JSON.stringify(s?.of) !== JSON.stringify(of)) {
      s = { of, args: await args(), request: randomUUID() };
      job.steps[key] = s;
      save(c);
    }
    // turned down or failed, it cost nothing, and the next go is a new one. With anything else that goes wrong it may
    // still be going on there, paid for, so it's kept to be asked after
    const over = () => {
      delete job.steps[key];
      save(c);
    };
    if (!s.task) {
      try {
        s.task = (await m.call(tool, { ...s.args, request_id: s.request })).task_id as string;
      } catch (e) {
        if (e instanceof Declined) over();
        throw e;
      }
      save(c);
    }
    const from = Date.now(),
      waits = m.takes("get_task", "wait_seconds");
    for (;;) {
      const t = await m.call("get_task", { task_id: s.task, ...(waits && { wait_seconds: 20 }) });
      if (t.status === "SUCCEEDED") {
        tell(says, 100);
        return t;
      }
      if (t.status === "FAILED" || t.status === "CANCELED") {
        over();
        throw new Refused(`Meshy không làm được: ${t.error || t.status}`);
      }
      if (Date.now() - from > LONGEST)
        throw new Error("Meshy vẫn đang làm, lâu hơn một giờ rồi: lát nữa bấm thử lại");
      if (t.progress !== job.progress) tell(says, t.progress ?? 0);
      if (!waits) await wait(Number(process.env.MESHY_POLL ?? 5000));
    }
  }
  const upload = async (file: string) => {
      const b = readFileSync(join(folder(c.id), file)),
        to = await m.call("create_upload", {
          purpose: "image",
          format: picture(b),
          size_bytes: b.length,
        }),
        r = await fetch(safe(to.upload_url), {
          method: to.upload_method ?? "PUT",
          headers: to.upload_headers,
          body: b,
          signal: AbortSignal.timeout(120_000),
        });
      if (!r.ok) throw new Error(`không gửi được hình cho Meshy (${r.status})`);
      return to.upload_id as string;
    },
    /** Has what a finished task made, of the model `base`, in place of the file there was. */
    fetched = async (
      task: string,
      base: string,
      of: string,
      as: (b: Uint8Array) => Uint8Array | Promise<Uint8Array> = (b) => b,
      bones?: string,
    ) => {
      tell("Đang tải model về", 100);
      const { url } = await m.call("download_model", { task_id: task, format: "glb" }),
        b = await as(await had(url)),
        is = inside(b);
      put(join(folder(c.id), "model.glb"), b);
      c.model = { task: base, picture: of, version: task, ...is, ...(bones && { bones }) };
    },
    /** Bones come with a walk and a run, already paid for. They're a help and no more: without them it's still done. */
    free = async (b: Uint8Array) => {
      if (!m.takes("download_model", "animation")) return b;
      for (const [animation, name] of [
        ["walking", "Walking"],
        ["running", "Running"],
      ])
        try {
          const { url } = await m.call("download_model", {
            task_id: c.rig!.task,
            format: "glb",
            animation,
          });
          b = joined(b, await had(url), name);
        } catch (e: any) {
          console.error(`${c.id} has no ${animation}: ${e.message}`);
        }
      return b;
    };

  const { given } = job;
  if (job.does === "draw") {
    const prompt = given.from ? given.words : `${given.words}\n\n${POSE[c.kind]}`,
      t = given.from
        ? await step(
            "draw",
            "Đang sửa hình",
            "image_to_image",
            { prompt, from: given.from },
            async () => ({ prompt, image_upload_id: await upload(given.from) }),
          )
        : await step("draw", "Đang vẽ", "text_to_image", { prompt });
    addPicture(c, await had(t.image_urls[0]), given.words);
  } else if (job.does === "model") {
    const { task_id } = await step(
      "model",
      "Đang dựng 3D",
      "image_to_3d",
      { from: given.picture, kind: c.kind },
      async () => ({
        image_upload_id: await upload(given.picture),
        should_texture: true,
        ...(c.kind !== "still" && { should_remesh: true, target_polycount: FACES }),
        ...(c.kind === "biped" && { pose_mode: "t-pose" }),
      }),
    );
    await fetched(task_id, task_id, given.picture);
    c.rig = c.moves = c.whole = undefined;
  } else {
    const base = c.model!,
      height = given.height as number,
      fingers = given.fingers as boolean | undefined,
      alone = job.does === "rig",
      had = c.moves ?? [],
      { rig, moves, adds } = needs(c, height, given.moves ?? [], fingers);
    if (rig) {
      const { task_id } = await step("rig", "Đang gắn xương", "rig_model", {
        task_id: base.task,
        // left out, it's given a person's bones
        ...(c.kind === "quadruped" && { animation_type: "quadruped" }),
        height_meters: height,
        ...(fingers && { include_fingers: true }),
      });
      c.rig = { of: base.task, height, task: task_id, ...(fingers && { fingers }) };
      // those it had were for the bones before
      c.moves = undefined;
      save(c);
    }
    if (alone) {
      await fetched(c.rig!.task, base.task, base.picture, free, c.rig!.task);
      c.whole = undefined;
      c.job = undefined;
      return save(c);
    }
    const { task_id } = await step("move", "Đang tập cử động", "animate_model", {
      task_id: c.rig!.task,
      action_ids: moves.map((a) => a.id),
    });
    try {
      await fetched(
        task_id,
        base.task,
        base.picture,
        (b) => {
          if (!adds || !(had.length || base.bones === c.rig!.task)) return base.bones ? free(b) : b;
          try {
            return joined(readFileSync(join(folder(c.id), "model.glb")), b);
          } catch (e) {
            // with no moves paid for before, there's nothing to lose by taking these with the bones they came on
            if (!(e instanceof Unlike) || had.length) throw e;
            return b;
          }
        },
        base.bones && c.rig!.task,
      );
    } catch (e) {
      if (!(e instanceof Unlike)) throw e;
      c.whole = job.over = true;
      throw new Refused(
        "Meshy trả về bộ xương khác nên không ghép thêm được: chọn lại và làm cả bộ, giá mới ghi trên nút",
      );
    }
    c.moves = given.moves;
  }
  c.job = undefined;
  save(c);
}
/** Starts a job, or goes on with the one that stopped, and says so at once: how it goes is in the character. */
function start(c: Character) {
  if (busy(c)) throw new Refused("nhân vật này đang được làm, đợi xong đã");
  running.add(c.id);
  c.job!.error = undefined;
  save(c);
  run(c)
    .catch((e) => {
      if (!(e instanceof Refused)) console.error(e);
      c.job!.error = e.message;
      save(c);
    })
    .finally(() => {
      running.delete(c.id);
      for (const f of after) f();
    });
}
/** Told whenever a job is over, however it went. */
export const after = new Set<() => void>();
const begin = (c: Character, does: Does, given: object) => {
  if (busy(c)) throw new Refused("nhân vật này đang được làm, đợi xong đã");
  c.job = { does, given, steps: {}, says: "Đang gửi cho Meshy", progress: 0 };
  start(c);
};
const known = (c: Character, file: unknown) => {
  if (!c.pictures.some((p) => p.file === file)) throw new Refused("không có hình đó");
};
export function draw(id: string, { words, from }: { words: string; from?: string }) {
  const c = load(id);
  words = `${words ?? ""}`.trim();
  if (!words) throw new Refused("hãy tả nhân vật bằng vài câu");
  if (words.length > 1500) throw new Refused("tả ngắn lại, dưới 1500 chữ cái");
  if (from) known(c, from);
  begin(c, "draw", { words, from });
}
export function model(id: string, { picture }: { picture: string }) {
  const c = load(id);
  known(c, picture);
  begin(c, "model", { picture });
}
/** What has to be made, and paid for, for it to have these moves: only those it hasn't, where its bones are still right. */
export function needs(c: Character, height: number, moves: Move[], fingers = c.rig?.fingers) {
  const rig =
      !c.rig ||
      c.rig.of !== c.model?.task ||
      c.rig.height !== height ||
      !c.rig.fingers !== !fingers,
    has = c.moves ?? [],
    keeps = !rig && !c.whole && has.every((a) => moves.some((x) => x.id === a.id));
  return {
    rig,
    /** they go beside what it has */
    adds: keeps,
    moves: keeps ? moves.filter((a) => !has.some((x) => x.id === a.id)) : moves,
  };
}
type Bones = { height: number; fingers?: boolean };
function movable(id: string, { height, fingers }: Bones) {
  const c = load(id);
  if (c.kind === "still") throw new Refused("đồ vật thì không có cử động");
  if (!c.model) throw new Refused("dựng 3D trước đã");
  if (!(height > 0 && height <= 100)) throw new Refused("chiều cao tính bằng mét, lớn hơn 0");
  // not said, they stay as they are: other bones would be paid for again. Four legs have no fingers to give any to
  return { c, fingers: c.kind === "biped" && (fingers ?? c.rig?.fingers) === true };
}
/** Bones and no moves: a scene can turn them itself, and moves can come later. */
export function rig(id: string, given: Bones) {
  const { c, fingers } = movable(id, given),
    { height } = given;
  if (!needs(c, height, [], fingers).rig && c.model!.joints?.length)
    throw new Refused("nhân vật đã có bộ xương này rồi");
  begin(c, "rig", { height, fingers });
}
export function move(id: string, { height, fingers: hands, moves }: Bones & { moves: Move[] }) {
  const { c, fingers } = movable(id, { height, fingers: hands });
  if (!Array.isArray(moves) || !moves.length) throw new Refused("chọn ít nhất một cử động");
  if (new Set(moves.map((a) => a.id)).size !== moves.length || !moves.every((a) => a.id >= 0))
    throw new Refused("có cử động bị chọn hai lần");
  const more = needs(c, height, moves, fingers).moves.length;
  if (!more) throw new Refused("nhân vật đã có đủ những cử động này");
  if (more > MOVES) throw new Refused(`mỗi lần làm được tối đa ${MOVES} cử động mới`);
  begin(c, "move", {
    height,
    fingers,
    moves: moves.map(({ id, name }) => ({ id, name: `${name}` })),
  });
}
export function retry(id: string) {
  const c = load(id);
  if (!c.job || c.job.over) throw new Refused("không có gì đang dở");
  start(c);
}
/** Goes on with what was under way when this last stopped. What failed waits for somebody to ask. */
export function resume() {
  for (const c of all()) if (c.job && !c.job.error) start(c);
}
