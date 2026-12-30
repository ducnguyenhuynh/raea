// Meshy's hosted MCP server, spoken to with nothing in between. It keeps no session and streams nothing: each message is
// one POST with its own bearer, answered in JSON. Their package for running it here stops working on 15 March 2027, so
// it isn't used.
import { bearer, Refused, safe, SERVER } from "./auth.ts";

/** A tool said no: nothing was started, and nothing charged. */
export class Declined extends Refused {}
const VERSION = "2025-11-25",
  TRIES = 4;
type Tool = {
  name: string;
  inputSchema?: { properties?: Record<string, unknown>; required?: string[] };
};
export type Meshy = {
  tools: Tool[];
  /** whether a tool takes an argument, for one that came later than others */
  takes: (tool: string, arg: string) => boolean;
  /** Runs a tool. One that starts a task is only safe to try again with the `request_id` it had. */
  call: (tool: string, args?: Record<string, unknown>) => Promise<any>;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The answer to message `id`, in JSON or as the one event of a stream. */
function answer(type: string, text: string, id: number): any {
  const all = type.includes("text/event-stream")
    ? text.split(/\r?\n/).flatMap((l) => (l.startsWith("data:") ? [l.slice(5)] : []))
    : [text];
  for (const one of all)
    try {
      const m = JSON.parse(one);
      if (m?.id === id) return m;
    } catch {}
}

export async function connect(): Promise<Meshy> {
  let next = 1,
    version = VERSION;
  async function send(method: string, params?: object, answered = true): Promise<any> {
    const id = next++;
    let token = await bearer(),
      renewed = false;
    for (let go = 1; ; go++) {
      let r: Response, text: string;
      try {
        r = await fetch(safe(SERVER), {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": version,
          },
          body: JSON.stringify({ jsonrpc: "2.0", ...(answered && { id }), method, params }),
          signal: AbortSignal.timeout(90_000),
        });
        text = await r.text();
      } catch (e: any) {
        if (go === TRIES)
          throw new Error(`không tới được Meshy (${e.cause?.message ?? e.message})`);
        await wait(2 ** go * 500);
        continue;
      }
      if (r.status === 401 && !renewed) {
        renewed = true;
        token = await bearer(token);
        continue;
      }
      if (r.status === 401)
        throw new Refused("Meshy không nhận lần đăng nhập này nữa: bấm Kết nối Meshy lại");
      if (r.status === 403)
        throw new Refused(
          /ip_not_authorized/.test(text)
            ? "API key này bị giới hạn địa chỉ IP nên server MCP của Meshy không dùng được: lấy key không giới hạn, hoặc bấm Kết nối Meshy"
            : `Meshy từ chối: ${text.slice(0, 300)}`,
        );
      if ((r.status === 429 || r.status >= 500) && go < TRIES) {
        await wait(Math.min(30, Number(r.headers.get("retry-after")) || 2 ** go) * 1000);
        continue;
      }
      if (!r.ok) throw new Error(`Meshy trả lời ${r.status} (${method})`);
      if (!answered) return;
      const m = answer(r.headers.get("content-type") ?? "", text, id);
      if (!m) throw new Error(`Meshy không trả lời (${method})`);
      if (m.error) throw new Refused(`Meshy từ chối: ${m.error.message}`);
      return m.result;
    }
  }
  const hello = await send("initialize", {
    protocolVersion: VERSION,
    capabilities: {},
    clientInfo: { name: "raea-plugin", version: "0.1.0" },
  });
  version = hello.protocolVersion ?? VERSION;
  await send("notifications/initialized", undefined, false);
  const tools: Tool[] = [];
  for (let cursor: string | undefined; ; ) {
    const page = await send("tools/list", cursor ? { cursor } : {});
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  const of = (name: string) => tools.find((t) => t.name === name)?.inputSchema,
    takes = (tool: string, arg: string) => !!of(tool)?.properties?.[arg];
  return {
    tools,
    takes,
    async call(name, args = {}) {
      // their tools have no version, so what's sent is held against what they say today, before it can cost anything
      const is = of(name);
      if (!is) throw new Refused(`Meshy hiện không có ${name} cho tài khoản này`);
      const odd = Object.keys(args).filter((a) => !takes(name, a)),
        less = (is.required ?? []).filter((a) => !(a in args));
      if (odd.length || less.length)
        throw new Refused(
          `Meshy đã đổi ${name} nên chưa gửi gì, plugin cần cập nhật (${[
            odd.length && `không nhận ${odd.join(", ")}`,
            less.length && `đòi thêm ${less.join(", ")}`,
          ]
            .filter(Boolean)
            .join("; ")})`,
        );
      const r = await send("tools/call", { name, arguments: args }),
        texts: string[] = (r.content ?? []).flatMap((c: any) => (c.type === "text" ? c.text : []));
      if (r.isError) throw new Declined(texts.join(" ").trim() || `Meshy từ chối ${name}`);
      if (r.structuredContent) return r.structuredContent;
      // the same in words: a note perhaps, then the answer as one line of JSON
      for (const line of texts.join("\n").split("\n").reverse())
        try {
          return JSON.parse(line);
        } catch {}
      throw new Error(`không đọc được câu trả lời của Meshy (${name})`);
    },
  };
}
