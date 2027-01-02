// Stands in for the claude command: it says what it was started with, and does what the message tells it to, a line for
// each thing. Nobody's allowance is spent on it.
//
//   say TEXT · shot · fail · gate {"tool_name":…,"input":…} · show FOLDER · hang · broken TEXT · cut
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const args = process.argv.slice(2),
  of = (name) => args[args.indexOf(name) + 1],
  dir = process.env.HOME,
  known = join(dir, "sessions"),
  again = args.includes("--resume") && of("--resume"),
  session = again || of("--session-id"),
  tell = (o) => process.stdout.write(`${JSON.stringify({ session_id: session, ...o })}\n`),
  event = (e) => tell({ type: "stream_event", event: e }),
  { page } = JSON.parse(of("--mcp-config")).mcpServers;

if (again && !(existsSync(known) && readFileSync(known, "utf8").includes(again))) {
  console.error(`No conversation found with session ID: ${again}`);
  process.exit(1);
}
appendFileSync(known, `${session}\n`);

const written = async (text) => {
  event({ type: "message_start" });
  event({ type: "content_block_start", content_block: { type: "text", text: "" } });
  for (const w of text.match(/\S+\s*/g) ?? []) {
    event({ type: "content_block_delta", delta: { type: "text_delta", text: w } });
    await new Promise((r) => setTimeout(r, 15));
  }
};
const say = async (text) => {
  await written(text);
  tell({ type: "assistant", message: { content: [{ type: "text", text }] } });
};
let n = 0;
const use = (name, input) => {
  const id = `toolu_${++n}`;
  tell({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
  return (content, is_error = false) =>
    tell({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] },
    });
};
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
/** What the page's own tool answers. */
const called = async (name, args) => {
  const r = await fetch(page.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  return JSON.parse(/^data: (.*)$/m.exec(await r.text())[1]).result;
};
const DOES = {
  say,
  async shot() {
    use("mcp__raea__look", { folder: "vat-ly/tap-1", file: "a.mp4", at: "0:03" })([
      { type: "image", source: { type: "base64", media_type: "image/png", data: PNG } },
    ]);
  },
  async fail() {
    use("mcp__raea__run", { folder: "vat-ly/tap-1", line: ["check"] })("broken", true);
  },
  async gate(what) {
    await say((await called("ask", JSON.parse(what))).content[0].text);
  },
  async show(folder) {
    await say(JSON.stringify(await called("show", { folder })));
  },
  async hang() {
    use("mcp__raea__run", { folder: "vat-ly/tap-1", line: ["render", "scene.tsx", "a.mp4"] });
    const p = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)"], { stdio: "ignore" });
    writeFileSync(join(dir, "pids"), `${process.pid} ${p.pid}`);
    process.on("SIGINT", () => {}); // it takes its time, so it isn't waited for
    await new Promise(() => {});
  },
  async broken(text) {
    tell({ type: "result", subtype: "error_during_execution", is_error: true, result: text });
    process.exit(1);
  },
  async cut() {
    await written("nửa câu");
    await say("cả câu");
  },
};
let done = false;
createInterface({ input: process.stdin })
  .on("line", async (l) => {
    const { content } = JSON.parse(l).message;
    appendFileSync(
      join(dir, "started"),
      `${JSON.stringify({ args, content, env: Object.keys(process.env), cwd: process.cwd() })}\n`,
    );
    tell({ type: "system", subtype: "init" });
    for (const line of content.at(-1).text?.split("\n") ?? []) {
      const [, what, rest] = /^(\w+) ?(.*)$/.exec(line) ?? [];
      if (Object.hasOwn(DOES, what ?? "")) await DOES[what](rest);
    }
    tell({ type: "result", subtype: "success", is_error: false, result: "" });
    done = true;
  })
  // it ends once nobody has more to say, and not before
  .on("close", () => process.exit(done ? 0 : 3));
