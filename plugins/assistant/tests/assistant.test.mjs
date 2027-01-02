// The assistant, whole: its panel's side of it, in front of something that answers as raea does, and a claude that's only
// a stand-in. What's tried most is what it could do that nobody said it may.
//
//   node --test "plugins/**/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { open, raea, undo, until, wait } from "../../tests/portal.mjs";

const here = (f) => fileURLToPath(new URL(f, import.meta.url));

/** What a panel has of a conversation, as it's told. */
function follow(base, id) {
  const is = { items: [], news: [], going: undefined },
    stop = new AbortController();
  undo.push(() => stop.abort());
  (async () => {
    const r = await fetch(`${base}/~assistant/api/${id}/events`, { signal: stop.signal });
    let left = "";
    for await (const d of r.body.pipeThrough(new TextDecoderStream())) {
      const parts = (left + d).split("\n\n");
      left = parts.pop();
      for (const p of parts.filter((p) => p.startsWith("data: "))) {
        const m = JSON.parse(p.slice(6));
        is.news.push(m);
        if (m.items) Object.assign(is, m);
        else if ("going" in m) is.going = m.going;
        else is.items[m.n] = m.item;
      }
    }
  })().catch(() => {});
  return is;
}
async function set() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "raea-assistant-"))),
    root = join(dir, "phim"),
    bin = join(dir, "bin");
  mkdirSync(join(root, "vat-ly", "tap-1"), { recursive: true });
  writeFileSync(join(root, "vat-ly", "space.md"), "# Vật lý\n");
  mkdirSync(bin);
  for (const [name, does] of [
    ["claude", `exec "${process.execPath}" "${here("claude.mjs")}" "$@"`],
    ["raea", "exit 0"],
  ]) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${does}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const beside = await raea(join(dir, "raea-home"), root);
  const env = {
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      MESHY_API_KEY: "msy_secret",
      CLAUDECODE: "1",
    },
    is = {
      dir,
      root,
      bin,
      raea: beside,
      ...(await open(dir, env)),
      again: async () => {
        is.p.kill();
        Object.assign(is, await open(dir, env));
      },
      ask: async (path, body) => {
        const r = await fetch(`${is.base}/~assistant/api/${path}`, {
          ...(body && { method: "POST", body: JSON.stringify(body) }),
        });
        return r.json();
      },
      /** Says something, and comes back with the conversation, once it's over or as it is. */
      say: async (text, more = {}, over = true) => {
        const { id, error } = await is.ask("say", { text, ...more });
        assert.equal(error, undefined);
        const talk = follow(is.base, id);
        await until("it's there", () => talk.items.length);
        if (over) await until("it's over", () => talk.going === false);
        return Object.assign(talk, { id });
      },
      started: () =>
        readFileSync(join(dir, "started"), "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l)),
    };
  return is;
}
const last = (t) => t.items.at(-1),
  waiting = (t) =>
    until("it asks", () => t.items.findLast((i) => i.kind === "ask" && i.answer === undefined)),
  gate = (tool_name, input) => `gate ${JSON.stringify({ tool_name, input })}`;

test("what's said goes with what's on the screen, and what's done comes back as it's done", async () => {
  const on = await set(),
    seen = { space: "vat-ly", project: "tap-1", title: "Tập 1", file: "a.mp4", time: 63.25 },
    t = await on.say("shot\nfail\nsay **Xong** rồi nhé, xem thử đi", { seen });
  assert.deepEqual(
    t.items.map((i) => [i.kind, i.text, i.state]),
    [
      ["me", "shot\nfail\nsay **Xong** rồi nhé, xem thử đi", undefined],
      ["did", "Xem hình ở 0:03 của a.mp4", "done"],
      ["did", "Kiểm tra cảnh có lỗi không", "failed"],
      ["it", "**Xong** rồi nhé, xem thử đi", undefined],
    ],
  );
  const [{ content, cwd }] = on.started();
  assert.equal(
    content[0].text,
    '[On their screen: the project vat-ly/tap-1 ("Tập 1"), its video a.mp4 at 1:03.3]',
  );
  assert.equal(cwd, on.root);
  const shot = await fetch(`${on.base}/~assistant/pictures/${t.id}/${t.items[1].picture}`);
  assert.equal(shot.headers.get("content-type"), "image/png");
  assert.equal(last(t).live, undefined);
  assert.deepEqual(await on.ask("titles?space=vat-ly&project=tap-1"), {
    space: "vat-ly",
    project: "Tập 1",
  });

  // told as it's written, to whoever's looking then
  const { id } = await on.ask("say", { talk: t.id, text: "say một hai ba bốn năm sáu bảy tám" }),
    live = follow(on.base, id);
  await until("it's over", () => live.going === false);
  assert.ok(live.news.filter((m) => m.item?.live).length > 3, "word by word");
  assert.equal(last(live).text, "một hai ba bốn năm sáu bảy tám");
});

test("a line that was cut off is written again, and isn't there twice", async () => {
  const t = await (await set()).say("cut");
  assert.deepEqual(
    t.items.filter((i) => i.text).map((i) => i.text),
    ["cut", "cả câu"],
  );
});

test("a picture goes along, and nothing that isn't one", async () => {
  const on = await set(),
    png = readFileSync(here("claude.mjs"), "utf8").match(/"(iVBOR[^"]+)"/)[1],
    t = await on.say("say thấy rồi", { pictures: [`data:image/png;base64,${png}`] }),
    [{ content }] = on.started();
  assert.deepEqual(content[0], {
    type: "image",
    source: { type: "base64", media_type: "image/png", data: png },
  });
  assert.deepEqual(t.items[0].pictures, ["1.png"]);
  const { error } = await on.ask("say", { text: "x", pictures: ["data:text/html;base64,PGI+"] });
  assert.match(error, /chỉ nhận hình/);
});

test("it's given raea and the workspace's files, and nothing else of this computer", async () => {
  const on = await set();
  await on.say("say xin chào");
  const [{ args, env }] = on.started(),
    of = (name) => args[args.indexOf(name) + 1],
    { raea: r, page } = JSON.parse(of("--mcp-config")).mcpServers;
  for (const a of ["--restricted", "--strict-mcp-config", "--disable-slash-commands"])
    assert.ok(args.includes(a), a);
  assert.equal(of("--tools"), "Read,Edit,Write,Glob,Grep,AskUserQuestion", "no shell and no web");
  assert.doesNotMatch(of("--allowedTools"), /Edit|Write|raea__run/, "those go by the gate");
  // raea's own can't reach raea from behind the fence, so the page shows it instead
  assert.match(of("--allowedTools"), /mcp__page__show/);
  assert.equal(of("--disallowedTools"), "mcp__raea__show");
  assert.equal(of("--permission-mode"), "manual");
  assert.equal(of("--permission-prompt-tool"), "mcp__page__ask");
  assert.deepEqual([r.command, ...r.args].slice(-3), ["raea", "mcp", on.root]);
  if (process.platform === "darwin") assert.equal(r.command, "/usr/bin/sandbox-exec");
  // Claude gives up on a tool of the network's after five minutes, and somebody may be gone for longer
  assert.ok(page.timeout > 24 * 3_600_000 && r.timeout > 3_600_000);
  for (const k of ["MESHY_API_KEY", "CLAUDECODE"]) assert.ok(!env.includes(k), k);
  assert.ok(env.includes("CLAUDE_CODE_DISABLE_AUTO_MEMORY"));
});

test("a scene can be written without asking, and what isn't one can't", async () => {
  const on = await set(),
    write = (f, tool = "Write") => gate(tool, { file_path: f, content: "x" });
  for (const f of [join(on.root, "vat-ly/tap-1/scene.tsx"), "vat-ly/tap-1/brief.md"]) {
    const t = await on.say(write(f));
    assert.equal(JSON.parse(last(t).text).behavior, "allow", f);
    assert.ok(!t.items.some((i) => i.kind === "ask"));
  }
  assert.equal(
    JSON.parse(last(await on.say(gate("mcp__raea__run", { line: ["render", "a.tsx"] }))).text)
      .behavior,
    "allow",
  );
  const asks = await on.say(write(join(on.root, "vat-ly/tap-1/run.sh")), {}, false),
    { about } = await waiting(asks);
  assert.equal(about, "vat-ly/tap-1/run.sh", "where it is in the workspace");
  for (const what of [
    write(join(on.root, "vat-ly/tap-1/run.sh")),
    write(join(on.root, "vat-ly/raea.db")),
    write(join(on.root, "../elsewhere.tsx")),
    write(join(on.root, ".claude/settings.json"), "Edit"),
    gate("mcp__raea__run", { folder: "vat-ly/tap-1", line: ["step"] }),
    gate("mcp__raea__run", { folder: "vat-ly/tap-1", line: ["something-new"] }),
    gate("mcp__raea__run", { folder: "vat-ly/tap-1", line: "render" }),
    gate("mcp__raea__run", { folder: "vat-ly/tap-1", line: ["constructor"] }),
    gate("Bash", { command: "ls" }),
  ]) {
    const t = await on.say(what, {}, false),
      { id, choices } = await waiting(t);
    assert.deepEqual(
      choices.map((c) => c.name),
      ["Đồng ý", "Không"],
      what,
    );
    await on.ask(`${t.id}/answer`, { ask: id, is: "Không" });
    await until("it's over", () => t.going === false);
    assert.equal(JSON.parse(last(t).text).behavior, "deny", what);
  }
});

test("what it asks waits for a person, who can press or type", async () => {
  const on = await set(),
    step = gate("mcp__raea__run", { folder: "vat-ly/tap-1", line: ["step"] }),
    waits = async () =>
      (await (await fetch(`${on.base}/~plugins/list`)).json()).find((p) => p.at === "assistant")
        .waits;
  let t = await on.say(step, {}, false);
  const { id, about } = await waiting(t);
  assert.equal(about, "vat-ly/tap-1: raea step");
  assert.equal(await waits(), 1, "raea's menu says so");
  await on.ask(`${t.id}/answer`, { ask: id, is: "Đồng ý" });
  await until("it's over", () => t.going === false);
  assert.deepEqual(JSON.parse(last(t).text), {
    behavior: "allow",
    updatedInput: { folder: "vat-ly/tap-1", line: ["step"] },
  });
  assert.equal(await waits(), 0);

  t = await on.say(step, {}, false);
  await waiting(t);
  await on.ask("say", { talk: t.id, text: "khoan, để mai" });
  await until("it's over", () => t.going === false);
  const no = JSON.parse(last(t).text);
  assert.equal(no.behavior, "deny", "anything typed that isn't yes is no");
  assert.match(no.message, /khoan, để mai/);

  const questions = [
    { question: "Màu nào?", options: [{ label: "Đỏ", description: "ấm" }, { label: "Xanh" }] },
    { question: "Mấy giây?", options: [{ label: "3" }, { label: "5" }] },
  ];
  t = await on.say(gate("AskUserQuestion", { questions }), {}, false);
  const first = await waiting(t);
  assert.deepEqual(first.choices, [{ name: "Đỏ", about: "ấm" }, { name: "Xanh" }]);
  await on.ask(`${t.id}/answer`, { ask: first.id, is: "Đỏ" });
  await until("the next one", () => last(t).kind === "ask" && last(t).text === "Mấy giây?");
  await on.ask("say", { talk: t.id, text: "4 giây" });
  await until("it's over", () => t.going === false);
  assert.deepEqual(JSON.parse(last(t).text).updatedInput, {
    questions,
    answers: { "Màu nào?": "Đỏ", "Mấy giây?": "4 giây" },
  });
});

test("it stops when it's told to, with all it had started", async () => {
  const on = await set(),
    t = await on.say("hang", {}, false);
  await until("it draws", () => existsSync(join(on.dir, "pids")) && last(t).state === "now");
  const pids = readFileSync(join(on.dir, "pids"), "utf8").split(" ").map(Number),
    alive = (p) => {
      try {
        return process.kill(p, 0);
      } catch {
        return false;
      }
    };
  assert.ok(pids.every(alive));
  assert.match((await on.ask(`${t.id}/remove`, {})).error, /dừng việc đang làm/);
  // and what's said meanwhile is what's done next
  await on.ask("say", { talk: t.id, text: "say làm cái này" });
  await on.ask(`${t.id}/stop`, {});
  await until("the next is done", () => last(t).text === "làm cái này");
  await until("they're gone", () => !pids.some(alive));
  assert.deepEqual(
    t.items.map((i) => i.state ?? i.text),
    ["hang", "failed", "say làm cái này", "Đã dừng.", "làm cái này"],
  );

  rmSync(join(on.dir, "pids"));
  await on.ask("say", { talk: t.id, text: "hang" });
  await until("it draws again", () => existsSync(join(on.dir, "pids")));
  const more = readFileSync(join(on.dir, "pids"), "utf8").split(" ").map(Number);
  on.p.kill("SIGTERM");
  await until("nothing's left when raea is closed", () => !more.some(alive));
});

test("a conversation is there after raea was closed, though Claude has forgotten it", async () => {
  const on = await set(),
    t = await on.say("say chào bạn");
  let [is] = on.started();
  const session = is.args[is.args.indexOf("--session-id") + 1];
  await on.say("say nhớ chứ", { talk: t.id });
  is = on.started()[1];
  assert.equal(is.args[is.args.indexOf("--resume") + 1], session);
  await until("it's kept", () => existsSync(join(on.dir, "data/raea-assistant", `${t.id}.json`)));

  await on.again();
  assert.deepEqual(
    (await on.ask("talks?space=vat-ly")).map((x) => [x.id, x.title, x.going]),
    [[t.id, "say chào bạn", false]],
  );
  rmSync(join(on.dir, "sessions"));
  const back = await on.say("say vẫn nhớ", { talk: t.id });
  assert.equal(last(back).text, "vẫn nhớ");
  assert.equal(back.items.length, 6, "and it doesn't say that anything went wrong");
  is = on.started()[2];
  assert.match(is.content[0].text, /They: say chào bạn\n\nYou: chào bạn\n\nThey: say nhớ chứ/);

  await on.ask(`${t.id}/remove`, {});
  assert.deepEqual(await on.ask("talks?space=vat-ly"), []);
  assert.ok(existsSync(join(on.dir, "data/raea-assistant/.trash", `${t.id}.json`)));
});

test("when it can't go on it says why, and what there's to do", async () => {
  const on = await set(),
    why = async (text) => last(await on.say(text)).text;
  assert.match(await why("broken Not logged in · Please run /login"), /chưa đăng nhập/);
  assert.match(await why("broken API Error: 500"), /Có lỗi.*làm tiếp.*500/);
  rmSync(join(on.bin, "claude"));
  await on.again();
  // whatever claude this computer has isn't to be started by a test
  const { base } = await open(on.dir, { PATH: on.bin }),
    { id } = await (
      await fetch(`${base}/~assistant/api/say`, { method: "POST", body: '{"text":"chào"}' })
    ).json(),
    t = follow(base, id);
  await until("it's over", () => t.going === false);
  assert.match(last(t).text, /chưa có Claude Code/);
});

test("no other site gets in, and the gate opens for nobody but Claude", async () => {
  const on = await set(),
    { port } = new URL(on.base),
    get = (path, headers = {}, method = "GET") =>
      new Promise((done) =>
        request({ host: "127.0.0.1", port, path, method, headers }, (r) => {
          r.resume();
          done(r.statusCode);
        }).end(method === "POST" ? '{"text":"say x"}' : undefined),
      );
  assert.equal(
    await get("/~assistant/api/say", { origin: "https://elsewhere.example" }, "POST"),
    403,
  );
  assert.equal(await get("/~assistant/api/talks", { host: "elsewhere.example" }), 403);
  assert.equal(await get("/~assistant/gate/guess", {}, "POST"), 404);
  assert.equal(await get("/~assistant/pictures/..%2F..%2Fconfig/1.png"), 404);
  assert.equal(await get("/~assistant/routes.ts"), 404);
  assert.ok(!existsSync(join(on.dir, "started")), "and nothing was started");
  const { error } = await on.ask("say", { text: "say x", talk: "../../config" });
  assert.match(error, /không có cuộc trò chuyện/);
  // what a page says is on the screen is only ever names
  await on.say("say x", {
    seen: { space: "vat-ly", project: "../..", title: "a]\n[b", file: "x/y.mp4", time: -1 },
  });
  assert.equal(on.started()[0].content[0].text, '[On their screen: the space vat-ly ("a   b")]');
});

test("it opens a project in raea's window, where raea is open on the same workspace", async () => {
  const on = await set(),
    shown = async (folder) => JSON.parse(last(await on.say(`show ${folder}`)).text);
  assert.deepEqual(await shown("vat-ly/tap-1"), {
    content: [{ type: "text", text: "It's showing vat-ly/tap-1." }],
  });
  const { method, body } = on.raea.asked.find((a) => a.url === "/api/show");
  assert.deepEqual([method, body], ["POST", { at: "vat-ly/tap-1" }]);

  on.raea.asked.length = 0;
  const t = await on.say("say xin chào");
  writeFileSync(
    join(on.dir, "raea-home/open.json"),
    JSON.stringify({ url: on.raea.url, root: on.dir }),
  );
  await on.ask("say", { talk: t.id, text: "show vat-ly" });
  await until("it's over", () => t.items.length > 2 && t.going === false);
  assert.equal(JSON.parse(last(t).text).isError, true, "it's open on something else");
  assert.ok(!on.raea.asked.some((a) => a.url === "/api/show"));
});

test("raea is held in where it does what the assistant wants", {
  skip: process.platform !== "darwin",
}, async () => {
  const on = await set(),
    out = join(on.dir, "secret");
  writeFileSync(out, "s");
  writeFileSync(join(on.root, "jobs.db"), "raea's");
  mkdirSync(join(on.dir, "tmp"));
  const line = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { fenced } = await import(${JSON.stringify(here("../fence.ts"))});
         console.log(JSON.stringify(fenced(${JSON.stringify(on.root)}, ["/bin/bash", "-c", process.argv[1]])))`,
        `echo a > "${on.root}/vat-ly/in"; echo b > "${on.dir}/out"; echo c > "${on.dir}/tmp/t"
         echo d > "${on.root}/jobs.db"; echo e > "${on.root}/jobs.db-wal"
         for p in ${new URL(on.base).port} ${new URL(on.raea.url).port}; do
           (: > /dev/tcp/127.0.0.1/$p) && echo "reached $p"; done
         read x < "${out}" && echo read; /usr/bin/true && echo ran; echo end`,
      ],
      {
        env: {
          PATH: on.bin,
          HOME: on.dir,
          TMPDIR: join(on.dir, "tmp"),
          RAEA_HOME: join(on.dir, "raea-home"),
        },
        encoding: "utf8",
      },
    ),
    [command, ...args] = JSON.parse(line.stdout),
    { stdout } = spawnSync(command, args, { encoding: "utf8" });
  assert.equal(
    stdout,
    "end\n",
    "it read nothing of theirs, started nothing, and reached neither the page that says yes nor raea",
  );
  assert.ok(existsSync(join(on.root, "vat-ly/in")) && existsSync(join(on.dir, "tmp/t")));
  assert.equal(readFileSync(join(on.root, "jobs.db"), "utf8"), "raea's", "what raea does next");
  assert.ok(!existsSync(join(on.root, "jobs.db-wal")));
  assert.ok(!existsSync(join(on.dir, "out")));
});

test("what it writes is shown as text, lists and links, and never as a page's own", async () => {
  class Element {
    constructor(tag) {
      Object.assign(this, { tag, childNodes: [], dataset: {} });
    }
    append(...l) {
      this.childNodes.push(...l);
    }
    toString() {
      const { tag, href } = this;
      return `<${tag}${href ? ` ${href}` : ""}>${this.childNodes.join("")}</${tag}>`;
    }
  }
  globalThis.document = { createElement: (tag) => new Element(tag) };
  const { words } = await import("../page/words.js"),
    is = (text) => words(text).join("");
  assert.equal(
    is("Xong **cả hai** `a.mp4`.\nDòng hai"),
    "<p>Xong <b>cả hai</b> <code>a.mp4</code>.<br></br>Dòng hai</p>",
  );
  assert.equal(
    is("Có:\n- một\n- hai\n  nữa\n\n3. ba"),
    "<p>Có:</p><ul><li>một</li><li>hai nữa</li></ul><ol><li>ba</li></ol>",
  );
  assert.equal(
    is("## Đầu\n```\n<b>x</b>\n```"),
    "<p><b>Đầu</b></p><pre><code><b>x</b></code></pre>",
  );
  assert.equal(
    is("[xem](https://a.example/b) và [đây](javascript:alert(1))"),
    "<p><a https://a.example/b>xem</a> và đây)</p>",
  );
  assert.equal(is("2 * 3 * 4 và a_b_c"), "<p>2 * 3 * 4 và a_b_c</p>");
  assert.equal(is("```\nchưa xong"), "<pre><code>chưa xong</code></pre>");
  for (const f of ["../page/words.js", "../page/page.js"])
    assert.doesNotMatch(
      readFileSync(here(f), "utf8"),
      /innerHTML|insertAdjacentHTML|document\.write/,
    );
});

test("what's known of raea is still so", () => {
  const read = (f) => readFileSync(here(`../../../${f}`), "utf8"),
    mcp = read("sdk/mcp.ts"),
    commands = read("sdk/edit/commands.ts"),
    own = read("plugins/assistant/leave.ts");
  for (const t of ["where: {}", "run: {", "look: {", "show: {"]) assert.ok(mcp.includes(t), t);
  assert.match(mcp, /THEIRS = \["approve", "read", "share"\]/, "a person's word stays a person's");
  const list = own.slice(own.indexOf("COMMANDS:"), own.indexOf("WRITES"));
  for (const [, c] of list.matchAll(/^ {4}(\w+): /gm))
    if (!["render", "help"].includes(c)) assert.match(commands, new RegExp(`^  ${c}: \\[`, "m"), c);
  const looks = read("library/css/base.css"),
    drawn = ["menu.js", "assistant/page/page.css", "meshy/page/page.css"].map((f) =>
      read(`plugins/${f}`),
    );
  for (const [, c] of drawn.join("\n").matchAll(/var\(--([\w-]+)/g))
    assert.match(looks, new RegExp(`^  --${c}:`, "m"), `the plugins draw with --${c}`);
  assert.match(read("ui/main.tsx"), /location\.hash = `\/\$\{to\.map\(encodeURIComponent\)/);
  assert.match(
    read("library/solid/player.tsx"),
    /<video\n\s+ref=\{\(v\) => \{\n\s+video = v;/,
    "page.js reads the moment off it",
  );
});

test("the panel's classes are its own, whatever raea's stylesheet comes to have", () => {
  const read = (f) => readFileSync(here(f), "utf8"),
    css = read("../page/page.css").replace(/\/\*[^]*?\*\//g, ""),
    has = [...css.matchAll(/\.([a-z][\w-]*)(?=[^;{}]*\{)/g)].map((m) => m[1]),
    given = [...read("../page/page.js").matchAll(/class: ([^,}\n]+)/g)].flatMap((m) =>
      [...m[1].matchAll(/"([^"]+)"/g)].flatMap((s) => s[1].split(" ")),
    );
  assert.ok(has.length > 10 && given.length > 10);
  for (const c of [...has, ...given]) assert.match(c, /^a-/);
  assert.doesNotMatch(read("../../../ui/app.css"), /\.a-[a-z]/);
});
