// A Meshy to try things on: its sign-in and its MCP server, as docs/hosted-server.md in meshy-dev/meshy-mcp-server says
// they behave, with the arguments its tools took on 30 December 2026 (tools.json, from its tools/list). It turns down whatever the real one would, and counts what it charges.
//
//   node plugins/meshy/tests/mock.mjs [PORT] [MODEL.glb]     to look at the page with nothing to pay
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";

const TOOLS = JSON.parse(readFileSync(new URL("tools.json", import.meta.url), "utf8")),
  COST = { text_to_image: 9, image_to_image: 9, image_to_3d: 30, rig_model: 5 },
  LIBRARY = [
    "Idle",
    "Walking_Woman",
    "Running",
    "Wave_One_Hand",
    "Talk_with_Hands",
    "Agree_Gesture",
  ];

/** A .glb of one triangle hung on one bone, with clips of these names. */
export function glb(names, bone = "mixamorig:Hips", rigged = false) {
  const at = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    times = new Float32Array([0, 1.5]),
    turns = new Float32Array([0, 0, 0, 1, 0, 0.7071, 0, 0.7071]),
    bin = Buffer.concat([at, times, turns].map((a) => Buffer.from(a.buffer))),
    json = Buffer.from(
      JSON.stringify({
        asset: { version: "2.0" },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ name: bone, mesh: 0 }],
        ...(rigged && { skins: [{ joints: [0] }] }),
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        animations: names.map((name) => ({
          name,
          channels: [{ sampler: 0, target: { node: 0, path: "rotation" } }],
          samplers: [{ input: 1, output: 2 }],
        })),
        buffers: [{ byteLength: bin.length }],
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: 36 },
          { buffer: 0, byteOffset: 36, byteLength: 8 },
          { buffer: 0, byteOffset: 44, byteLength: 32 },
        ],
        accessors: [
          {
            bufferView: 0,
            componentType: 5126,
            count: 3,
            type: "VEC3",
            min: [0, 0, 0],
            max: [1, 1, 0],
          },
          { bufferView: 1, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1.5] },
          { bufferView: 2, componentType: 5126, count: 2, type: "VEC4" },
        ],
      }),
    ),
    text = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, " ")]),
    n = (...l) => Buffer.from(new Uint32Array(l).buffer);
  return Buffer.concat([
    n(0x46546c67, 2, 28 + text.length + bin.length),
    n(text.length, 0x4e4f534a),
    text,
    n(bin.length, 0x004e4942),
    bin,
  ]);
}
/** A .png of one colour. */
export function png(hue = 0, size = 256) {
  const crc = (b) => {
      let c = ~0;
      for (const x of b) {
        c ^= x;
        for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
      }
      return ~c >>> 0;
    },
    part = (name, data) => {
      const body = Buffer.concat([Buffer.from(name), data]),
        out = Buffer.alloc(body.length + 8);
      out.writeUInt32BE(data.length, 0);
      body.copy(out, 4);
      out.writeUInt32BE(crc(body), body.length + 4);
      return out;
    },
    head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([
    Buffer.from([0]),
    Buffer.concat(Array(size).fill(Buffer.from([240 - hue * 40, 200, 80 + hue * 50]))),
  ]);
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    part("IHDR", head),
    part("IDAT", deflateSync(Buffer.concat(Array(size).fill(line)))),
    part("IEND", Buffer.alloc(0)),
  ]);
}

/** Starts one. What it's been through is in what it gives back, and `does` can be set to have it misbehave. */
export async function meshy({ port = 0, model, polls = 2 } = {}) {
  const is = {
      charged: 0,
      asked: [],
      tasks: new Map(),
      by: new Map(),
      uploads: new Map(),
      clients: new Set(),
      codes: new Map(),
      tokens: new Set(),
      renewals: new Map(),
      renewed: 0,
      /** cut: the connection goes after a create has been taken. fail: the next task fails. slow: tasks don't finish.
       *  bone: what the bone is called in what's made from now on */
      does: {},
    },
    fit = (name, args) => {
      const s = TOOLS.find((t) => t.name === name).inputSchema;
      for (const k of s.required ?? []) if (!(k in args)) return `missing ${k}`;
      for (const [k, v] of Object.entries(args)) {
        const p = s.properties?.[k];
        if (!p) return `unexpected ${k}`;
        const kinds = [p.type].flat(),
          kind = Array.isArray(v) ? "array" : typeof v;
        if (!kinds.includes(kind) && !(kind === "number" && kinds.includes("integer")))
          return `${k} is a ${kind}`;
        if (p.enum && !p.enum.includes(v)) return `${k} can't be ${v}`;
        if (p.maxItems && v.length > p.maxItems) return `${k} is too long`;
      }
    },
    run = (name, a, base) => {
      if (name === "get_balance")
        return {
          balance: 500 - is.charged,
          prices: { text_to_image: 9, image_to_image: 9, image_to_3d: 30 },
          other_prices: { rig_model: 5, animate_model: 3 },
        };
      if (name === "list_animations")
        return {
          animations: LIBRARY.map((n, i) => ({
            action_id: i,
            name: n,
            category: "DailyActions",
            sub_category: "",
            preview_url: `${base}/picture/${i % 4}.png`,
            rig_type: a.rig_type ?? "biped",
          })).filter((x) => x.name.toLowerCase().includes((a.search ?? "").toLowerCase())),
          total: LIBRARY.length,
        };
      if (name === "create_upload") {
        const id = randomUUID();
        is.uploads.set(id, { size: a.size_bytes });
        return {
          upload_id: id,
          purpose: a.purpose,
          upload_url: `${base}/upload/${id}`,
          upload_method: "PUT",
          upload_headers: { "content-type": `image/${a.format}` },
          upload_expires_at: 0,
          expires_at: 0,
        };
      }
      if (name === "get_task") {
        const t = is.tasks.get(a.task_id);
        if (!t) return { no: "Task not found" };
        if (t.status !== "SUCCEEDED" && t.status !== "FAILED" && !is.does.slow) {
          t.progress = Math.min(100, t.progress + 100 / polls);
          if (t.progress >= 100) t.status = t.bad ? "FAILED" : "SUCCEEDED";
          if (t.status === "FAILED") is.charged -= t.cost;
        }
        return {
          task_id: a.task_id,
          task_type: t.tool,
          status: t.status,
          progress: Math.round(t.progress),
          ...(t.status === "FAILED" && { error: "Pose estimation failed" }),
          ...(/image$/.test(t.tool) && { image_urls: [`${base}/picture/${t.n % 4}.png`] }),
        };
      }
      if (name === "download_model") {
        if (a.animation && is.tasks.get(a.task_id)?.tool !== "rig_model")
          return { no: "only a rigged character has these" };
        const of = a.animation ? `?animation=${a.animation}` : "";
        return { url: `${base}/model/${a.task_id}.glb${of}` };
      }
      // what's left starts a task, and costs
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4/.test(a.request_id))
        return { no: "request_id must be a UUID" };
      if (is.by.has(a.request_id)) return { task_id: is.by.get(a.request_id), status: "CREATED" };
      if (a.image_upload_id && !is.uploads.get(a.image_upload_id)?.there)
        return { no: "the upload isn't there" };
      if (name === "animate_model" && is.tasks.get(a.task_id)?.tool !== "rig_model")
        return { no: "not a rigged character" };
      const bones = (t) => t?.args.animation_type ?? "biped";
      if (
        name === "animate_model" &&
        is.does.legs &&
        bones(is.tasks.get(a.task_id)) !== is.does.legs
      )
        return { no: "these actions don't play on this rig" };
      if (name === "rig_model" && is.tasks.get(a.task_id)?.tool !== "image_to_3d")
        return { no: "not a textured model" };
      const cost = COST[name] ?? 3 * a.action_ids.length;
      if (is.charged + cost > 500) return { no: "Not enough credits" };
      const id = randomUUID();
      is.tasks.set(id, {
        tool: name,
        n: is.tasks.size,
        status: "PENDING",
        progress: 0,
        cost,
        args: a,
        bad: is.does.fail,
        bone: is.does.bone,
      });
      is.does.fail = false;
      is.by.set(a.request_id, id);
      is.charged += cost;
      return { task_id: id, task_type: name, status: "CREATED" };
    };
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const d of req) parts.push(d);
    const bytes = Buffer.concat(parts),
      base = `http://127.0.0.1:${server.address().port}`,
      url = new URL(req.url, base),
      form = new URLSearchParams(bytes.toString()),
      json = (o, status = 200, headers = {}) =>
        res
          .writeHead(status, { "content-type": "application/json", ...headers })
          .end(JSON.stringify(o)),
      tokens = (client) => {
        const access = randomUUID(),
          refresh = randomUUID();
        is.tokens = new Set([access]);
        is.renewals.set(refresh, client);
        return {
          access_token: access,
          refresh_token: refresh,
          expires_in: is.does.brief ? 1 : 900,
        };
      };
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp")
      return json({ resource: `${base}/mcp`, authorization_servers: [base] });
    if (url.pathname === "/.well-known/oauth-authorization-server")
      return json({
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        registration_endpoint: `${base}/register`,
        revocation_endpoint: `${base}/revoke`,
        code_challenge_methods_supported: ["S256"],
      });
    if (url.pathname === "/register") {
      const id = randomUUID();
      is.clients.add(id);
      return json({ client_id: id, ...JSON.parse(bytes) }, 201);
    }
    if (url.pathname === "/authorize") {
      const q = url.searchParams,
        code = randomUUID(),
        to = new URL(q.get("redirect_uri"));
      if (!is.clients.has(q.get("client_id")) || to.hostname !== "127.0.0.1") return json({}, 400);
      is.codes.set(code, { ...Object.fromEntries(q) });
      to.search = new URLSearchParams({ code, state: q.get("state"), iss: base });
      return res.writeHead(302, { location: `${to}` }).end();
    }
    if (url.pathname === "/token") {
      if (form.get("grant_type") === "refresh_token") {
        const client = is.renewals.get(form.get("refresh_token"));
        if (!client || client !== form.get("client_id"))
          return json({ error: "invalid_grant" }, 400);
        is.renewals.delete(form.get("refresh_token"));
        is.renewed++;
        return json(tokens(client));
      }
      const was = is.codes.get(form.get("code"));
      is.codes.delete(form.get("code"));
      if (
        !was ||
        was.redirect_uri !== form.get("redirect_uri") ||
        was.resource !== `${base}/mcp` ||
        createHash("sha256").update(form.get("code_verifier")).digest("base64url") !==
          was.code_challenge
      )
        return json({ error: "invalid_grant" }, 400);
      return json(tokens(was.client_id));
    }
    if (url.pathname === "/revoke") {
      is.tokens.clear();
      is.renewals.clear();
      return json({});
    }
    if (url.pathname.startsWith("/upload/")) {
      const up = is.uploads.get(url.pathname.split("/")[2]);
      if (req.method !== "PUT" || up?.size !== bytes.length) return json({}, 403);
      up.there = true;
      return res.writeHead(200).end();
    }
    if (url.pathname.startsWith("/picture/"))
      return res
        .writeHead(200, { "content-type": "image/png" })
        .end(png(Number(/\d/.exec(url.pathname)[0])));
    if (url.pathname.startsWith("/model/")) {
      const t = is.tasks.get(/model\/(.+)\.glb/.exec(url.pathname)[1]);
      return res
        .writeHead(200)
        .end(
          model
            ? readFileSync(model)
            : glb(
                url.searchParams.has("animation")
                  ? ["Armature|clip0"]
                  : (t.args.action_ids ?? []).map((n) => LIBRARY[n]),
                t.bone,
                /rig|animate/.test(t.tool),
              ),
        );
    }
    if (url.pathname !== "/mcp") return json({}, 404);
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    if (!is.tokens.has(token) && token !== "msy_test")
      return json({}, 401, { "www-authenticate": 'Bearer error="invalid_token"' });
    const m = JSON.parse(bytes),
      reply = (result) => json({ jsonrpc: "2.0", id: m.id, result });
    if (m.method === "initialize")
      return reply({ protocolVersion: "2025-11-25", capabilities: {} });
    if (m.id === undefined) return res.writeHead(202).end();
    if (m.method === "tools/list") return reply({ tools: TOOLS });
    const { name, arguments: a } = m.params,
      odd = fit(name, a),
      r = odd ? { no: odd } : run(name, a, base);
    is.asked.push({ name, args: a, refused: r.no });
    if (is.does.cut && a.request_id) {
      is.does.cut = false;
      return req.socket.destroy();
    }
    reply(
      r.no
        ? { isError: true, content: [{ type: "text", text: r.no }] }
        : { structuredContent: r, content: [{ type: "text", text: JSON.stringify(r) }] },
    );
  });
  await new Promise((on) => server.listen(port, "127.0.0.1", on));
  is.url = `http://127.0.0.1:${server.address().port}/mcp`;
  is.close = () => {
    server.close();
    server.closeAllConnections();
  };
  return is;
}
if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) {
  const { url } = await meshy({
    port: Number(process.argv[2] ?? 4555),
    model: process.argv[3],
    polls: 6,
  });
  console.log(`MESHY_MCP_URL=${url}`);
}
