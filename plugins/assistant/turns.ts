// One turn of a conversation: what somebody said goes to the Claude that's signed in on this computer, by its own command,
// and what it says and does comes back as it happens. It has raea's own tools for agents (raea mcp), and files in the
// workspace. What it wants to do that isn't let through waits here until whoever's at the page has said.
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { asked } from "../http.ts";
import { show } from "../raea.ts";
import { fenced } from "./fence.ts";
import { does, leave } from "./leave.ts";
import {
  type Choice,
  HOME,
  type Item,
  over,
  picture,
  put,
  type Seen,
  type Talk,
  tell,
} from "./talks.ts";

type Me = Extract<Item, { kind: "me" }>;
type Turn = {
  talk: Talk;
  child: ChildProcess;
  /** where it's asked what it may do, which nobody else knows */
  gate: string;
  stopping: boolean;
  asks: Map<string, (answer: string) => void>;
  /** said meanwhile */
  next: Me[];
};
const YES = "Đồng ý",
  NO = "Không",
  HOUR = 3_600_000,
  going = new Map<string, Turn>(),
  /** what's of the Claude Code this may have been started from, and keys that are none of its business */
  THEIRS =
    /^(MESHY_|CLAUDECODE$|CLAUDE_(EFFORT|PID)$|CLAUDE_CODE_(ENTRYPOINT|EXECPATH|CHILD_|SESSION_|MESSAGING_|STARTER_))/;

export const isGoing = (id: string) => going.has(id);
/** Whether it's somebody else's turn to say something. */
export const isWaiting = (id: string) => !!going.get(id)?.asks.size;
/** How many conversations wait for somebody to say something. */
export const waits = () => [...going.values()].filter((g) => g.asks.size).length;

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
/** What's on their screen, as it's told. */
function note({ space, project, title, file, time }: Seen): string {
  const at = project ? `the project ${space}/${project}` : `the space ${space}`;
  return `[On their screen: ${at}${title ? ` ("${title}")` : ""}${file ? `, its video ${file}` : ""}${time === undefined ? "" : ` at ${clock(time)}`}]`;
}
function told(t: Talk, said: Me[]) {
  return said.flatMap(({ text, seen, pictures = [] }) => [
    ...(seen?.space ? [{ type: "text", text: note(seen) }] : []),
    ...pictures.map((f) => ({
      type: "image",
      source: {
        type: "base64",
        media_type: `image/${f.endsWith("jpg") ? "jpeg" : f.split(".").at(-1)}`,
        data: readFileSync(join(HOME, "pictures", t.id, f)).toString("base64"),
      },
    })),
    ...(text ? [{ type: "text", text }] : []),
  ]);
}
/** What was said before, for a Claude that has forgotten it. */
const before = (t: Talk, said: Me[]) =>
  t.items
    .slice(0, t.items.indexOf(said[0]))
    .flatMap((i) =>
      i.kind === "me" ? [`They: ${i.text}`] : i.kind === "it" ? [`You: ${i.text}`] : [],
    )
    .join("\n\n")
    .slice(-40_000);

/** Says something in a conversation. What's said while it works is for after that, or answers what it waits for. */
export function say(t: Talk, me: Me, port: number) {
  put(t, me);
  const is = going.get(t.id);
  if (!is) return go(t, [me], port);
  if (is.asks.size && me.text && !me.pictures) for (const f of is.asks.values()) f(me.text);
  else is.next.push(me);
}
export function answer(t: Talk, ask: string, is: string) {
  going.get(t.id)?.asks.get(ask)?.(is);
}
/** Ends what it's doing: it, raea, and what raea was drawing. */
export function stop(t: Talk) {
  const is = going.get(t.id);
  if (!is || is.stopping) return;
  is.stopping = true;
  for (const f of is.asks.values()) f("");
  kill(is, "SIGINT");
  setTimeout(() => kill(is, "SIGKILL"), 4000).unref();
}
function kill({ child }: Turn, how: NodeJS.Signals) {
  try {
    if (child.pid) process.kill(-child.pid, how);
  } catch {} // it's gone
}
process.on("exit", () => {
  for (const g of going.values()) kill(g, "SIGKILL");
});

function go(t: Talk, said: Me[], port: number, forgotten = "") {
  const gate = randomBytes(24).toString("base64url"),
    again = t.session,
    session = again ?? randomUUID(),
    [command, ...args] = fenced(t.root, ["raea", "mcp", t.root]),
    servers = {
      // a film takes as long as it takes, and so does somebody who's gone for lunch
      raea: { command, args, timeout: 6 * HOUR },
      page: {
        type: "http",
        url: `http://127.0.0.1:${port}/~assistant/gate/${gate}`,
        timeout: 48 * HOUR,
      },
    },
    child = spawn(
      "claude",
      [
        ...["-p", "--input-format", "stream-json", "--output-format", "stream-json"],
        ...["--verbose", "--include-partial-messages"],
        // nothing of this computer's own settings, and its hands on files stay in the workspace
        ...["--restricted", "--strict-mcp-config", "--disable-slash-commands"],
        ...["--tools", "Read,Edit,Write,Glob,Grep,AskUserQuestion"],
        ...["--allowedTools", "Read,Glob,Grep,mcp__raea__where,mcp__raea__look,mcp__page__show"],
        ...["--disallowedTools", "mcp__raea__show"], // the fence keeps it from raea's window
        ...["--permission-mode", "manual", "--permission-prompt-tool", "mcp__page__ask"],
        ...["--mcp-config", JSON.stringify({ mcpServers: servers })],
        ...["--append-system-prompt", readFileSync(TOLD, "utf8")],
        ...(again ? ["--resume", again] : ["--session-id", session]),
      ],
      {
        cwd: t.root,
        detached: true, // so that all of it can be stopped at once
        env: {
          ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !THEIRS.test(k))),
          CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
          CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
          CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: "0",
        },
      },
    ),
    turn: Turn = { talk: t, child, gate, stopping: false, asks: new Map(), next: [] },
    doing = new Map<string, number>();
  going.set(t.id, turn);
  tell(t, { going: true });
  let live: number | undefined,
    result: any,
    limit: any,
    missing = false,
    wrong = "";
  const heard = (m: any) => {
    if (m.type === "system" && m.subtype === "init") {
      t.session = m.session_id;
    } else if (m.type === "stream_event") {
      const e = m.event;
      // what was cut off is written again
      if (e.type === "message_start" && live !== undefined) {
        put(t, { kind: "it", text: "" }, live);
        live = undefined;
      } else if (e.type === "content_block_start" && e.content_block?.type === "text")
        live = put(t, { kind: "it", text: "", live: true });
      else if (e.type === "content_block_delta" && e.delta?.type === "text_delta") {
        const is = live !== undefined && t.items[live];
        if (is && is.kind === "it") put(t, { ...is, text: is.text + e.delta.text }, live);
      }
    } else if (m.type === "assistant")
      for (const c of m.message?.content ?? []) {
        if (c.type === "text") {
          put(t, { kind: "it", text: c.text }, live);
          live = undefined;
        } else if (c.type === "tool_use" && c.name !== "AskUserQuestion")
          doing.set(
            c.id,
            put(t, { kind: "did", id: c.id, text: does(c.name, c.input), state: "now" }),
          );
      }
    else if (m.type === "user")
      for (const c of Array.isArray(m.message?.content) ? m.message.content : []) {
        const n = c.type === "tool_result" ? doing.get(c.tool_use_id) : undefined,
          is = n !== undefined && t.items[n];
        if (!is || is.kind !== "did") continue;
        const shot = (Array.isArray(c.content) ? c.content : []).find(
          (x: any) => x.type === "image" && x.source?.type === "base64",
        );
        put(
          t,
          {
            ...is,
            state: c.is_error ? "failed" : "done",
            ...(shot && { picture: picture(t, shot.source.data, shot.source.media_type) }),
          },
          n,
        );
      }
    else if (m.type === "rate_limit_event") limit = m.rate_limit_info;
    else if (m.type === "result") {
      result = m;
      child.stdin!.end(); // open until now, or it takes whoever's asked to have gone
    }
  };
  child.on("error", (e: any) => {
    missing = e.code === "ENOENT";
    wrong += e.message;
  });
  child.stdin!.on("error", () => {});
  child.stderr!.on("data", (d) => {
    wrong = (wrong + d).slice(-2000);
  });
  createInterface({ input: child.stdout! }).on("line", (l) => {
    let m: any;
    try {
      m = JSON.parse(l);
    } catch {
      return;
    }
    try {
      heard(m);
    } catch (e) {
      console.error(e); // a line it didn't expect isn't worth the rest of the turn
    }
  });
  child.stdin!.write(
    `${JSON.stringify({
      type: "user",
      message: {
        role: "user",
        content: [
          ...(forgotten
            ? [{ type: "text", text: `[What was said here before:\n\n${forgotten}]` }]
            : []),
          ...told(t, said),
        ],
      },
    })}\n`,
  );
  child.on("close", () => {
    for (const f of turn.asks.values()) f("");
    kill(turn, "SIGKILL"); // whatever it left behind
    going.delete(t.id);
    const why = `${result?.is_error ? (result.result ?? result.errors ?? "") : ""}\n${result ? "" : wrong}`;
    // Claude Code clears out old conversations of its own, and what's here is still here
    if (again && !turn.stopping && /No conversation found/i.test(`${why}${wrong}`)) {
      t.session = undefined;
      return go(t, [...said, ...turn.next], port, before(t, said));
    }
    over(t);
    if (turn.stopping) put(t, { kind: "end", text: "Đã dừng." });
    else if (!result || result.is_error)
      put(t, { kind: "end", text: ended(why.trim(), missing, limit) });
    if (turn.next.length) go(t, turn.next, port);
    else tell(t, { going: false });
  });
}
const TOLD = fileURLToPath(new URL("told.md", import.meta.url));
/** Why it ended before it was done, and what there's to do about it. */
function ended(why: string, missing: boolean, limit: any): string {
  if (missing)
    return "Máy này chưa có Claude Code. Cài theo hướng dẫn ở claude.com/claude-code, đăng nhập, rồi mở lại raea.";
  if (/log ?in|authenticat|oauth/i.test(why))
    return "Claude trên máy này chưa đăng nhập hoặc đã hết phiên. Mở Terminal, gõ claude, rồi gõ /login.";
  if (limit?.status === "rejected") {
    const at = limit.resetsAt && new Date(limit.resetsAt * 1000);
    return `Tài khoản Claude đã dùng hết lượt.${at ? ` Dùng lại được từ ${at.toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "numeric" })}.` : ""}`;
  }
  return `Có lỗi nên phải dừng. Nhắn "làm tiếp" để thử lại.${why ? ` (${why.slice(0, 300)})` : ""}`;
}

/** Puts a question on the page, and comes back with what was picked, or typed instead. "" is that nobody will say. */
function ask(g: Turn, text: string, choices: Choice[], about?: string): Promise<string> {
  const id = randomUUID(),
    is: Item = { kind: "ask", id, text, choices, ...(about && { about }) },
    n = put(g.talk, is);
  return new Promise((done) =>
    g.asks.set(id, (answer) => {
      g.asks.delete(id);
      put(g.talk, { ...is, answer }, n);
      done(answer);
    }),
  );
}
/** Whether it may do what it's about to. */
async function may(g: Turn, tool: string, input: any): Promise<object> {
  const no = (message: string) => ({ behavior: "deny", message });
  if (g.stopping) return no("They stopped it.");
  if (tool === "AskUserQuestion") {
    const answers: Record<string, string> = {};
    for (const q of input?.questions ?? []) {
      const said = await ask(
        g,
        `${q.question}`,
        (q.options ?? []).map((o: any) => ({ name: `${o.label}`, about: o.description })),
      );
      if (!said) return no("They didn't answer.");
      answers[q.question] = said;
    }
    return { behavior: "allow", updatedInput: { ...input, answers } };
  }
  const is = leave(tool, input, g.talk.root);
  if (is === true) return { behavior: "allow", updatedInput: input };
  const said = await ask(g, is.text, [{ name: YES }, { name: NO }], is.about);
  if (said === YES) return { behavior: "allow", updatedInput: input };
  return no(
    !said || said === NO
      ? "The person said no. Don't look for another way to do the same: go on without it, or ask what they'd like instead."
      : `The person didn't say yes. They said: ${said}`,
  );
}
/** Opens what it was working on in raea's window. */
const shows = (g: Turn, folder: string) =>
  show(g.talk.root, folder).then(
    () => ({ content: [{ type: "text", text: `It's showing ${folder}.` }] }),
    (e) => ({ isError: true, content: [{ type: "text", text: e.message }] }),
  );
/** Where Claude asks, and has raea's window show something: an MCP server that's only this. */
export async function gate(req: IncomingMessage, res: ServerResponse, token: string) {
  const g = [...going.values()].find((g) => g.gate === token);
  if (!g) return void res.writeHead(404).end();
  if (req.method !== "POST") return void res.writeHead(405).end();
  const m = await asked(req, 20_000_000);
  if (m.id === undefined) return void res.writeHead(202).end();
  const is = (of: object) => JSON.stringify({ jsonrpc: "2.0", id: m.id, ...of }),
    json = (of: object) =>
      void res.writeHead(200, { "content-type": "application/json" }).end(is(of));
  if (m.method === "initialize")
    return json({
      result: {
        protocolVersion: m.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "page", version: "1" },
      },
    });
  if (m.method === "tools/list")
    return json({
      result: {
        tools: [
          {
            name: "ask",
            description: "Asks the person",
            inputSchema: { type: "object", additionalProperties: true },
          },
          {
            name: "show",
            description:
              "Opens a space or a project in raea's own window, for the person you're working with to see.",
            inputSchema: {
              type: "object",
              properties: {
                folder: {
                  type: "string",
                  description: "Its folder in the workspace: space, or space/project",
                },
              },
              required: ["folder"],
            },
          },
        ],
      },
    });
  if (m.method !== "tools/call")
    return json({ error: { code: -32601, message: "no such method" } });
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
  res.flushHeaders();
  const still = setInterval(() => res.write(": still asking\n\n"), 15_000),
    { tool_name, input, folder } = m.params?.arguments ?? {},
    result =
      m.params?.name === "show"
        ? await shows(g, `${folder}`)
        : {
            content: [{ type: "text", text: JSON.stringify(await may(g, `${tool_name}`, input)) }],
          };
  clearInterval(still);
  res.end(`event: message\ndata: ${is({ result })}\n\n`);
}
