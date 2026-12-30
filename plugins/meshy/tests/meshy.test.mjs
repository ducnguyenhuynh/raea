// The Meshy plugin, whole: a portal of its own in front of something that answers as raea does, and a Meshy that charges
// nobody. What's tried most is what would cost somebody: paying twice, and another site reaching in.
//
//   node --test plugins/
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { meshy, png } from "./mock.mjs";

const here = (f) => fileURLToPath(new URL(f, import.meta.url)),
  wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  undo = [];
after(() => undo.forEach((f) => f()));
async function until(what, is, ms = 15_000) {
  for (const from = Date.now(); Date.now() - from < ms; await wait(30)) {
    const r = await is();
    if (r) return r;
  }
  throw new Error(`never: ${what}`);
}

/** Something that answers as raea does, and says what it was asked. `asks` is what its agents wait to be told. */
async function raea(home, root) {
  const asked = [],
    asks = [],
    pages = new Set(),
    s = createServer(async (req, res) => {
      const parts = [];
      for await (const d of req) parts.push(d);
      const body = parts.length ? JSON.parse(Buffer.concat(parts)) : undefined,
        json = (o) =>
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(o));
      asked.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (req.url === "/api/events") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        pages.add(res);
        return void res.write('data: {"changed":"demo"}\n\n');
      }
      if (req.url === "/")
        return res
          .writeHead(200, {
            "content-type": "text/html",
            "content-security-policy": "frame-src 'self'",
          })
          .end("<!doctype html><head><title>raea</title></head><body></body>");
      if (req.url === "/api")
        return json({
          spaces: [
            { name: "vat-ly", projects: [{ name: "tap-1", title: "Tập 1", archived: false }] },
          ],
        });
      if (req.url === "/api/vat-ly/stage") return json({ asks });
      if (req.url === "/api/vat-ly/answer") {
        asks.find((a) => `${a.id}` === body.args[0]).answer = { text: body.args[1] };
        return json({ edits: [] });
      }
      json([]);
    });
  await new Promise((on) => s.listen(0, "127.0.0.1", on));
  undo.push(() => {
    s.close();
    s.closeAllConnections();
  });
  mkdirSync(home, { recursive: true });
  const url = `http://127.0.0.1:${s.address().port}/`;
  writeFileSync(join(home, "open.json"), JSON.stringify({ url, root }));
  const ask = (why, text = "Nhân vật quac cần thêm cử động") => {
    const a = { id: asks.length + 1, text, why };
    asks.push(a);
    for (const p of pages) p.write('data: {"changed":"vat-ly"}\n\n');
    return a;
  };
  return { asked, url, ask };
}
/** A portal in a process of its own, with everything it keeps in `dir`. */
async function portal(dir, is, env = {}) {
  const port = 20_000 + Math.floor(Math.random() * 30_000),
    p = spawn(process.execPath, [here("../../serve.ts"), "--port", `${port}`], {
      env: {
        ...process.env,
        HOME: dir,
        RAEA_HOME: join(dir, "raea-home"),
        XDG_CONFIG_HOME: join(dir, "config"),
        XDG_DATA_HOME: join(dir, "data"),
        MESHY_MCP_URL: is.url,
        MESHY_API_KEY: "msy_test",
        MESHY_ENV: join(dir, ".env"), // never the one that's really there
        MESHY_POLL: "40",
        BROWSER: join(dir, "browser"),
        ...env,
      },
      stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"],
    }),
    base = `http://127.0.0.1:${port}`;
  undo.push(() => p.kill("SIGKILL"));
  await until("the portal is up", () =>
    fetch(`${base}/~plugins/list`).then(
      (r) => r.ok,
      () => false,
    ),
  );
  const ask = async (path, body) => {
    const r = await fetch(`${base}/~meshy/api/${path}`, {
      ...(body && { method: "POST", body: JSON.stringify(body) }),
    });
    return r.json();
  };
  return {
    base,
    ask,
    who: async (id) => (await ask("")).characters.find((c) => c.id === id),
    done: (id) =>
      until("the job is over", async () => {
        const c = (await ask("")).characters.find((x) => x.id === id);
        return !c.busy && c;
      }),
    kill: () => p.kill("SIGKILL"),
  };
}
async function set({ signed = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "raea-meshy-")),
    root = join(dir, "phim"),
    is = await meshy();
  undo.push(is.close);
  mkdirSync(join(root, "vat-ly"), { recursive: true });
  writeFileSync(join(root, "vat-ly", "space.md"), "# Vật lý\n");
  // a browser that says yes to whatever it's shown
  writeFileSync(join(dir, "browser"), `#!${process.execPath}\nfetch(process.argv[2]);\n`, {
    mode: 0o755,
  });
  const r = await raea(join(dir, "raea-home"), root);
  return { dir, root, is, raea: r, on: await portal(dir, is, signed ? {} : { MESHY_API_KEY: "" }) };
}
const made = (is, tool) => is.asked.filter((a) => a.name === tool && !a.refused);

test("a character, from words to a space", async () => {
  const { is, on, root } = await set(),
    { id, characters } = await on.ask("new", { name: "Giáo sư Quạc", kind: "biped" });
  assert.equal(id, "giao-su-quac");
  assert.equal(characters.length, 1, "the answer has what's just been made in it");
  await on.ask(`${id}/draw`, { words: "một con vịt" });
  let c = await on.done(id);
  assert.equal(c.job, undefined, c.job?.error);
  assert.match(made(is, "text_to_image")[0].args.prompt, /^một con vịt\n\n.*T-pose/s);

  await on.ask(`${id}/draw`, { words: "kính to hơn", from: "1.png" });
  c = await on.done(id);
  assert.deepEqual(
    c.pictures.map((p) => p.file),
    ["1.png", "2.png"],
  );
  assert.equal(made(is, "image_to_image")[0].args.prompt, "kính to hơn");

  await on.ask(`${id}/model`, { picture: "2.png" });
  c = await on.done(id);
  assert.equal(c.job, undefined, c.job?.error);
  assert.deepEqual([c.model.triangles, c.model.clips], [1, []]);
  const { pose_mode, target_polycount } = made(is, "image_to_3d")[0].args;
  assert.deepEqual([pose_mode, target_polycount], ["t-pose", 100_000]);

  const moves = await on.ask("moves?kind=biped&search=wa"),
    two = moves.map(({ id, name }) => ({ id, name }));
  assert.deepEqual(
    two.map((a) => a.name),
    ["Walking_Woman", "Wave_One_Hand"],
  );
  await on.ask(`${id}/move`, { height: 1.2, moves: two });
  c = await on.done(id);
  assert.deepEqual(
    c.model.clips.map((k) => [k.name, k.seconds]),
    [
      ["Walking_Woman", 1.5],
      ["Wave_One_Hand", 1.5],
    ],
  );
  assert.equal(is.charged, 9 + 9 + 30 + 5 + 6);

  // leaving one out means making the set again, on the bones it has already
  await on.ask(`${id}/move`, { height: 1.2, moves: [two[0]] });
  c = await on.done(id);
  assert.equal(is.charged, 59 + 3);

  await on.ask(`${id}/link`, { root, space: "vat-ly", on: true });
  const at = join(root, "vat-ly", "characters");
  // the list of moves comes a moment after
  await until("the moves are listed", () => existsSync(join(at, "moves-biped.md")));
  assert.deepEqual(readdirSync(at).sort(), ["characters.md", "giao-su-quac.glb", "moves-biped.md"]);
  assert.match(
    readFileSync(join(at, "characters.md"), "utf8"),
    /## Giáo sư Quạc\n.*"\.\.\/characters\/giao-su-quac\.glb".*\n- Plays: `Walking_Woman` \(1\.5 s\)/,
  );
  assert.ok(existsSync(join(root, "skills", "nhan-vat-3d.md")));
  const had = await fetch(`${on.base}/~meshy/files/${id}/model.glb?save`);
  assert.match(had.headers.get("content-disposition"), /attachment; filename="giao-su-quac\.glb"/);
  assert.deepEqual(
    Buffer.from(await had.arrayBuffer()),
    readFileSync(join(at, "giao-su-quac.glb")),
  );

  // made again, the space keeps the one it has until somebody says so
  await on.ask(`${id}/move`, { height: 1.2, moves: [two[1]] });
  c = await on.done(id);
  assert.notEqual(c.links[0].version, c.model.version);
  assert.match(readFileSync(join(at, "characters.md"), "utf8"), /Walking_Woman/);
  await on.ask(`${id}/link`, { root, space: "vat-ly", on: false });
  assert.ok(!existsSync(join(at, "giao-su-quac.glb")));
  assert.deepEqual(
    is.asked.filter((a) => a.refused),
    [],
    "Meshy took everything it was sent",
  );
});

test("nothing is paid for twice", async () => {
  const { is, on, dir } = await set(),
    { id } = await on.ask("new", { name: "A", kind: "still" });
  // the line goes just after Meshy took it: asked again, with the same request_id
  is.does.cut = true;
  await on.ask(`${id}/draw`, { words: "x" });
  await on.done(id);
  assert.equal(is.asked.filter((a) => a.name === "text_to_image").length, 2);
  assert.equal(is.charged, 9);

  // the portal is killed while Meshy works, and goes on by itself when it's back
  is.does.slow = true;
  await on.ask(`${id}/model`, { picture: "1.png" });
  await until("it's been asked", () => made(is, "image_to_3d").length);
  await until("it's written down", () =>
    /"task"/.test(readFileSync(join(dir, "data/raea-meshy", id, "character.json"), "utf8")),
  );
  on.kill();
  is.does.slow = false;
  const again = await portal(dir, is),
    c = await again.done(id);
  assert.ok(c.model, c.job?.error);
  assert.equal(made(is, "image_to_3d").length, 1);
  assert.equal(is.charged, 39);

  // while one thing's being made, a second press is turned down
  is.does.slow = true;
  await again.ask(`${id}/draw`, { words: "y" });
  assert.match((await again.ask(`${id}/draw`, { words: "y" })).error, /đang được làm/);
  await until("it's been asked", () => made(is, "text_to_image").length === 3);
  assert.equal(is.charged, 48);
});

test("a sign-in that ends half way doesn't lose what was paid for", async () => {
  const { is, on, dir } = await set({ signed: false });
  assert.match((await on.ask("account")).error, /chưa kết nối Meshy/);
  const sign = async () => {
    await on.ask("login", {});
    await until("signed in", async () => {
      const a = await on.ask("");
      assert.equal(a.wrong, undefined);
      return a.signed && !a.signing;
    });
  };
  await sign();
  // raea's agents may read what's in raea's own folder, so it isn't there
  const kept = join(dir, "config/raea-meshy/session.json");
  assert.equal(statSync(kept).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(join(dir, "raea-home")), ["open.json"]);
  assert.equal((await on.ask("account")).balance, 500);

  // an access token lasts a quarter of an hour. It's renewed once, however many ask at once
  is.tokens.clear();
  const all = await Promise.all([1, 2, 3, 4].map(() => on.ask("account")));
  assert.deepEqual(
    all.map((a) => a.balance),
    [500, 500, 500, 500],
  );
  assert.equal(is.renewed, 1);

  // somebody takes the plugin's leave away at Meshy while it draws
  const { id } = await on.ask("new", { name: "C", kind: "still" });
  is.does.slow = true;
  await on.ask(`${id}/draw`, { words: "x" });
  await until("it's been asked", () => made(is, "text_to_image").length);
  is.tokens.clear();
  is.renewals.clear();
  let c = await on.done(id);
  assert.match(c.job.error, /chưa kết nối Meshy/);
  is.does.slow = false;
  await sign();
  await on.ask(`${id}/retry`, {});
  c = await on.done(id);
  assert.equal(c.pictures.length, 1, c.job?.error);
  assert.equal(made(is, "text_to_image").length, 1);
  assert.equal(is.charged, 9);
  await on.ask("logout", {});
  assert.ok(!existsSync(kept));
});

test("four legs get four legs' bones, and four legs' moves", async () => {
  const { is, on } = await set(),
    { id } = await on.ask("new", { name: "Chó", kind: "quadruped" });
  is.does.legs = "quadruped";
  await fetch(`${on.base}/~meshy/api/${id}/picture`, { method: "PUT", body: png() });
  await on.ask(`${id}/model`, { picture: "1.png" });
  await on.done(id);
  assert.equal(made(is, "image_to_3d")[0].args.pose_mode, undefined);
  const [first] = await on.ask("moves?kind=quadruped&search=");
  assert.equal(made(is, "list_animations").at(-1).args.rig_type, "quadruped");
  await on.ask(`${id}/move`, { height: 0.6, moves: [{ id: first.id, name: first.name }] });
  const c = await on.done(id);
  assert.equal(c.job, undefined, c.job?.error);
  assert.equal(made(is, "rig_model")[0].args.animation_type, "quadruped");
});

test("a key in .env is enough, and goes no further than Meshy", async () => {
  const { dir, is } = await set();
  writeFileSync(join(dir, ".env"), "OTHER=1\nMESHY_API=msy_test\n");
  const on = await portal(dir, is, { MESHY_API_KEY: undefined }),
    a = await on.ask("");
  assert.deepEqual([a.signed, a.key], [true, true]);
  assert.equal((await on.ask("account")).balance, 500);
  assert.doesNotMatch(JSON.stringify(a), /msy_/);
  // changed while it's open
  writeFileSync(join(dir, ".env"), "MESHY_API=msy_wrong\n");
  const { error } = await on.ask("account");
  assert.match(error, /không nhận API key/);
  assert.doesNotMatch(error, /msy_/);
});

/** A character of this name that has a model, with these moves, in the space of the test. */
async function had({ is, on, root }, moves = []) {
  const { id } = await on.ask("new", { name: "Quạc", kind: "biped" });
  await fetch(`${on.base}/~meshy/api/${id}/picture`, { method: "PUT", body: png() });
  await on.ask(`${id}/model`, { picture: "1.png" });
  await on.done(id);
  if (moves.length) {
    await on.ask(`${id}/move`, { height: 1.5, moves });
    await on.done(id);
  }
  await on.ask(`${id}/link`, { root, space: "vat-ly", on: true });
  is.charged = 0;
  return id;
}
const IDLE = { id: 0, name: "Idle" },
  WAVE = { id: 3, name: "Wave_One_Hand" },
  clips = (c) => c.model.clips.map((k) => k.name);

test("one move more costs one move, and the ones there were stay", async () => {
  const at = await set(),
    { is, on } = at,
    id = await had(at, [IDLE]);
  await on.ask(`${id}/move`, { height: 1.5, moves: [IDLE, WAVE] });
  let c = await on.done(id);
  assert.equal(c.job, undefined, c.job?.error);
  assert.deepEqual(clips(c), ["Idle", "Wave_One_Hand"]);
  assert.equal(is.charged, 3);
  assert.deepEqual(made(is, "animate_model").at(-1).args.action_ids, [3]);
  assert.match(
    (await on.ask(`${id}/move`, { height: 1.5, moves: [WAVE, IDLE] })).error,
    /đã có đủ/,
  );

  // bones that aren't those it had: nothing's spoiled, and nothing more is spent before somebody says so
  is.does.bone = "Other";
  const walk = { id: 1, name: "Walking_Woman" },
    all = { height: 1.5, moves: [IDLE, WAVE, walk] };
  await on.ask(`${id}/move`, all);
  c = await on.done(id);
  assert.match(c.job.error, /không ghép thêm được/);
  assert.deepEqual(clips(c), ["Idle", "Wave_One_Hand"]);
  assert.match((await on.ask(`${id}/retry`, {})).error, /không có gì đang dở/);
  assert.equal(is.charged, 6);
  await on.ask(`${id}/move`, all);
  c = await on.done(id);
  assert.equal(clips(c).length, 3);
  assert.equal(is.charged, 6 + 9);
});

test("bones come by themselves, with a walk and a run that are free", async () => {
  const at = await set(),
    { is, on, root } = at,
    id = await had(at);
  assert.match((await on.ask(`${id}/rig`, { height: 0 })).error, /chiều cao/);
  await on.ask(`${id}/rig`, { height: 1.5, fingers: true });
  let c = await on.done(id);
  assert.equal(c.job, undefined, c.job?.error);
  assert.deepEqual([clips(c), c.model.joints], [["Walking", "Running"], ["mixamorig:Hips"]]);
  assert.equal(is.charged, 5);
  assert.equal(made(is, "rig_model")[0].args.include_fingers, true);
  assert.match((await on.ask(`${id}/rig`, { height: 1.5, fingers: true })).error, /đã có bộ xương/);

  // a move later goes beside them, on the bones that are there, whether or not fingers are said again
  await on.ask(`${id}/move`, { height: 1.5, moves: [WAVE] });
  c = await on.done(id);
  assert.equal(c.job, undefined, c.job?.error);
  assert.deepEqual(clips(c), ["Walking", "Running", "Wave_One_Hand"]);
  assert.equal(is.charged, 5 + 3);
  await on.ask(`${id}/link`, { root, space: "vat-ly", on: true });
  assert.match(
    readFileSync(join(root, "vat-ly", "characters", "characters.md"), "utf8"),
    /Bones a scene can turn itself: `mixamorigHips`/,
  );

  // left out, the set is made again, and what was free is there still
  await on.ask(`${id}/move`, { height: 1.5, moves: [IDLE] });
  c = await on.done(id);
  assert.deepEqual(clips(c), ["Idle", "Walking", "Running"]);
  assert.equal(is.charged, 8 + 3);

  // other bones are paid for, and the moves made for the old ones go
  await on.ask(`${id}/rig`, { height: 2, fingers: false });
  c = await on.done(id);
  assert.deepEqual([clips(c), c.moves], [["Walking", "Running"], undefined]);
  assert.equal(is.charged, 11 + 5);
});

test("the first moves are taken whole where they came on other bones", async () => {
  const at = await set(),
    { is, on } = at,
    id = await had(at);
  await on.ask(`${id}/rig`, { height: 1.5 });
  await on.done(id);
  is.does.bone = "Other";
  await on.ask(`${id}/move`, { height: 1.5, moves: [WAVE] });
  const c = await on.done(id);
  assert.equal(c.job, undefined, c.job?.error);
  assert.deepEqual(clips(c), ["Wave_One_Hand"]);
  assert.equal(is.charged, 5 + 3);
});

test("a film asks, a person says yes, and raea goes on", async () => {
  const at = await set(),
    { is, on, raea, root } = at,
    id = await had(at, [IDLE]),
    want = (n = 1) =>
      until("the film's question is seen", async () => {
        const { wants } = await on.ask("");
        return wants.length === n && wants;
      }),
    menu = async () => (await (await fetch(`${on.base}/~plugins/list`)).json())[0].waits;
  await until("the moves are listed", () =>
    existsSync(join(root, "vat-ly/characters/moves-biped.md")),
  );
  assert.match(
    readFileSync(join(root, "vat-ly/characters/moves-biped.md"), "utf8"),
    /## DailyActions\n.*Wave_One_Hand/s,
  );
  const q = raea.ask("- wave_one_hand: câu 1, chào\nIdle: câu 2\nMoonwalk: câu 9");
  let [w] = await want();
  assert.deepEqual(
    [w.title, w.moves, w.unknown, w.rig, w.yes],
    ["Tập 1", [{ ...WAVE, why: "câu 1, chào" }], ["Moonwalk"], false, false],
  );
  assert.equal(await menu(), 1);
  await wait(300);
  assert.equal(is.charged, 0, "nothing's spent by a question alone");
  assert.equal(q.answer, undefined);

  await on.ask("want", { key: w.key, yes: true });
  await until("raea is told", () => q.answer);
  assert.match(q.answer.text, /đã có đủ.*Không có trong thư viện: Moonwalk/);
  assert.equal(is.charged, 3);
  // and by then the space has them
  assert.match(
    readFileSync(join(root, "vat-ly/characters/characters.md"), "utf8"),
    /Plays: `Idle` \(1\.5 s\), `Wave_One_Hand`/,
  );
  await until("nothing waits", async () => (await menu()) === 0);

  // somebody says no
  const other = raea.ask("Running: câu 3");
  [w] = await want();
  await on.ask("want", { key: w.key, yes: false });
  assert.match(other.answer.text, /Dùng những cử động đang có/);
  assert.equal(is.charged, 3);

  // questions that are for a person, or about nobody here, are left alone
  raea.ask("Running: x", "Nhân vật ai-do cần thêm cử động");
  raea.ask("Running: x", "Bạn muốn phim dài bao lâu?");
  await wait(600);
  assert.deepEqual((await on.ask("")).wants, []);
  assert.ok((await on.ask(id)).error);
});

test("by itself it spends what it was allowed, and no more", async () => {
  const at = await set(),
    { is, on, raea } = at;
  await had(at, [IDLE]);
  assert.match((await on.ask("purse", { most: -1 })).error, /số nguyên/);
  assert.match((await on.ask("purse", { most: "all" })).error, /số nguyên/);
  await on.ask("purse", { most: 5 });
  const first = raea.ask("Wave_One_Hand: câu 1");
  await until("it's done by itself", () => first.answer);
  assert.equal(is.charged, 3);
  assert.equal((await on.ask("")).purse.spent, 3);
  const second = raea.ask("Running: câu 2");
  await until("it's seen", async () => (await on.ask("")).wants.length === 1);
  await wait(400);
  assert.equal(second.answer, undefined);
  assert.equal(is.charged, 3);
});

test("what fails costs nothing, and the next go is a new one", async () => {
  const { is, on } = await set(),
    { id } = await on.ask("new", { name: "B", kind: "biped" });
  await fetch(`${on.base}/~meshy/api/${id}/picture`, { method: "PUT", body: png() });
  await on.ask(`${id}/model`, { picture: "1.png" });
  await on.done(id);
  is.does.fail = true;
  const moves = [{ id: 0, name: "Idle" }];
  await on.ask(`${id}/move`, { height: 1, moves });
  let c = await on.done(id);
  assert.match(c.job.error, /Pose estimation failed/);
  assert.ok(c.model, "the model there was is still there");
  await on.ask(`${id}/retry`, {});
  c = await on.done(id);
  assert.equal(c.job, undefined, c.job?.error);
  assert.equal(new Set(made(is, "rig_model").map((a) => a.args.request_id)).size, 2);
  assert.equal(is.charged, 30 + 5 + 3);
});

test("raea's page is passed on as it is, with one line more", async () => {
  const { on, raea } = await set(),
    home = await fetch(`${on.base}/`),
    text = await home.text();
  assert.equal(
    text.replace('<script type="module" src="/~plugins/menu.js"></script>', ""),
    "<!doctype html><head><title>raea</title></head><body></body>",
  );
  assert.notEqual(text.length, 60);
  assert.equal(home.headers.get("content-security-policy"), "frame-src 'self'");
  // its events come as they happen
  const events = await fetch(`${on.base}/api/events`),
    { value } = await events.body.getReader().read();
  assert.match(new TextDecoder().decode(value), /changed/);
  // and what its page sends, raea takes for its own page's
  await fetch(`${on.base}/api/demo/note`, {
    method: "POST",
    headers: { origin: on.base },
    body: "{}",
  });
  const { headers } = raea.asked.at(-1);
  assert.equal(`${headers.origin}/`, raea.url);
  assert.equal(`http://${headers.host}/`, raea.url);
});

test("no other site gets in, to raea or to Meshy", async () => {
  const { on, raea, is } = await set(),
    before = raea.asked.length,
    port = new URL(on.base).port,
    as = (headers, path, method = "POST") =>
      new Promise((done) =>
        request({ host: "127.0.0.1", port, path, method, headers }, (r) => {
          r.resume();
          done(r.statusCode);
        }).end(method === "POST" ? "{}" : undefined),
      );
  for (const path of ["/~meshy/api/new", "/~meshy/api/login", "/api/demo/work"]) {
    assert.equal(
      await as({ host: `127.0.0.1:${port}`, origin: "https://evil.example" }, path),
      403,
    );
    // a name of theirs that leads to this computer
    assert.equal(await as({ host: `evil.example:${port}` }, path), 403);
  }
  assert.equal(raea.asked.length, before);
  assert.equal(is.asked.length, 0);
  // nothing of the plugin's own folder, or of anywhere else, by a way round
  for (const path of [
    "/~meshy/files/..%2F..%2Fconfig/model.glb",
    "/~meshy/files/x/..%2Fcharacter.json",
    "/~meshy/three/build/..%2F..%2F..%2Fpackage.json",
    "/~meshy/three/package.json",
    "/~meshy/auth.ts",
  ])
    assert.equal(await as({ host: `127.0.0.1:${port}` }, path, "GET"), 404, path);
});

test("a character only goes into a space there is, and over nothing of somebody's", async () => {
  const { on, root, dir } = await set(),
    { id } = await on.ask("new", { name: "Ghế", kind: "still" }),
    put = (o) => on.ask(`${id}/link`, { root, on: true, ...o });
  await fetch(`${on.base}/~meshy/api/${id}/picture`, { method: "PUT", body: png() });
  assert.match((await put({ space: "vat-ly" })).error, /dựng 3D trước/);
  await on.ask(`${id}/model`, { picture: "1.png" });
  await on.done(id);
  mkdirSync(join(dir, "ngoai"));
  writeFileSync(join(dir, "ngoai", "space.md"), "");
  symlinkSync(join(dir, "ngoai"), join(root, "loi-tat"));
  for (const o of [
    { space: "../ngoai" },
    { space: "loi-tat" },
    { space: "khong-co" },
    { root: dir, space: "ngoai" },
  ])
    assert.match((await put(o)).error, /không thấy space/, JSON.stringify(o));
  mkdirSync(join(root, "vat-ly", "characters"));
  writeFileSync(join(root, "vat-ly", "characters", "ghe.glb"), "mine");
  assert.match((await put({ space: "vat-ly" })).error, /không phải do plugin đặt/);
  assert.equal(readFileSync(join(root, "vat-ly", "characters", "ghe.glb"), "utf8"), "mine");
});

test("what's known of raea is still so", () => {
  const read = (f) => readFileSync(here(`../../../${f}`), "utf8"),
    main = read("ui/main.tsx");
  assert.match(main, /<nav class=\{\["rail"/, "menu.js looks for nav.rail");
  assert.match(main, /name="Settings"/, "menu.js puts the plugins above Settings");
  assert.match(main, /aria-label=\{l\.name\}/, "and knows it by its label");
  assert.match(read("ui/index.html"), /<\/head>/, "serve.ts adds its line there");
  assert.match(read("sdk/mcp.ts"), /open\.json/, "raea.ts reads where raea is open");
  assert.match(
    read("sdk/edit/project.ts"),
    /"space\.md"\)\) \|\| existsSync\(path\(root, d, "raea\.db"/,
  );
  assert.match(read("sdk/player/build.ts"), /\|glb\|/, "a scene can have a .glb");
});

test("the page's classes are its own, whatever raea's stylesheet comes to have", () => {
  const read = (f) => readFileSync(here(f), "utf8"),
    css = read("../page/page.css").replace(/\/\*[^]*?\*\//g, ""),
    js = read("../page/page.js"),
    has = [...css.matchAll(/\.([a-z][\w-]*)(?=[^;{}]*\{)/g)].map((m) => m[1]),
    given = [...js.matchAll(/class: ([^,}\n]+)/g)].flatMap((m) =>
      [...m[1].matchAll(/"([^"]+)"/g)].flatMap((s) => s[1].split(" ")),
    );
  assert.ok(has.length > 10 && given.length > 10);
  for (const c of [...has, ...given]) assert.match(c, /^m-/);
  assert.doesNotMatch(read("../../../ui/app.css"), /\.m-/);
});
