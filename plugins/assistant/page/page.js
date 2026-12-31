// The assistant's panel, beside whatever page of raea is open: what was said and done, as it happens, and somewhere to say
// more. What's on raea's page goes along with what's said, so "here" and "it" are understood.
import { words } from "./words.js";

const $ = (id) => document.getElementById(id),
  SVG = "http://www.w3.org/2000/svg",
  ICONS = {
    add: "M12 5v14M5 12h14",
    past: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2",
    close: "M6 6l12 12M18 6L6 18",
    picture: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01",
    send: "M12 19V5M6 11l6-6 6 6",
    stop: "M7 7h10v10H7z",
    done: "M5 12l5 5L19 7",
    failed: "M7 7l10 10M17 7L7 17",
    bin: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  };
/** An element. What's in it is only ever text or other elements. */
function h(tag, of = {}, ...inside) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(of))
    if (k.startsWith("on")) e[k] = v;
    else if (v === true) e.setAttribute(k, "");
    else if (v !== undefined && v !== false && v !== null) e.setAttribute(k, v);
  e.append(...inside.flat().filter((x) => x !== undefined && x !== null && x !== false));
  return e;
}
function icon(name) {
  const svg = document.createElementNS(SVG, "svg"),
    path = document.createElementNS(SVG, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}
const key = (name, says, onclick) =>
  h(
    "button",
    { type: "button", class: "a-key", "aria-label": says, title: says, onclick },
    icon(name),
  );

const LAST = "raea-assistant-talk";
let id = localStorage.getItem(LAST) ?? undefined,
  title = "",
  items = [],
  going = false,
  /** the list of earlier ones is what's shown */
  past = false,
  events,
  pictures = [];

async function ask(path, body) {
  const r = await fetch(`api/${path}`, body && { method: "POST", body: JSON.stringify(body) }),
    a = await r.json();
  if (!r.ok) throw new Error(a.error);
  return a;
}
let quiet;
function wrong(e) {
  const p = $("wrong");
  p.textContent =
    e.message === "Failed to fetch" ? "Không gọi được raea. Nó còn mở không?" : e.message;
  clearTimeout(quiet);
  quiet = setTimeout(() => {
    p.textContent = "";
  }, 8000);
}
const act = (path, body = {}) => ask(path, body).catch(wrong);

// ---- what's on raea's page ----
let named = { of: "" };
const clock = (s) => `${Math.floor(s / 60)}:${`${Math.floor(s % 60)}`.padStart(2, "0")}`;
function seen() {
  if (parent === window) return;
  const [space, project] = parent.location.hash
    .replace(/^#\/?/, "")
    .split("/")
    .map(decodeURIComponent);
  if (!space || space.startsWith("~")) return;
  const is = { space };
  if (project && !project.startsWith("~")) {
    is.project = project;
    const film = parent.document.querySelector("main video"),
      [, files, s, p, ...file] = film?.currentSrc
        ? new URL(film.currentSrc).pathname.split("/").map(decodeURIComponent)
        : [];
    if (files === "files" && s === space && p === project && file.length === 1) is.file = file[0];
    if (film?.currentSrc) is.time = Math.round(film.currentTime * 10) / 10;
  }
  const of = `${space}/${is.project ?? ""}`;
  if (named.of !== of) {
    named = { of, name: is.project ?? space };
    ask(`titles?${new URLSearchParams({ space, project: is.project ?? "" })}`)
      .then((t) => {
        if (named.of === of) named.name = t.project ?? t.space ?? named.name;
        look();
      })
      .catch(() => {});
  }
  return { ...is, title: named.name };
}
const screen = (s) =>
  `${s.title ?? s.project ?? s.space}${s.time === undefined ? "" : `, ${clock(s.time)}`}`;
function look() {
  const s = seen(),
    now = s ? `Đang xem: ${screen(s)}` : "";
  if ($("seen").textContent !== now) $("seen").textContent = now;
  $("seen").title = s?.file ?? "";
  const kind = `${!!s?.project}`;
  if (!items.length && !past && $("talk").dataset.kind !== kind) draw();
}

// ---- the conversation ----
function open(which) {
  events?.close();
  id = which;
  past = false;
  items = [];
  going = false;
  title = "";
  if (id) localStorage.setItem(LAST, id);
  else localStorage.removeItem(LAST);
  draw();
  if (!id) return;
  const from = new EventSource(`api/${id}/events`);
  events = from;
  from.onmessage = (e) => {
    const is = JSON.parse(e.data);
    if (from !== events) return;
    if (is.items) {
      ({ title, items, going } = is);
      if (!past) draw();
    } else if ("going" in is) {
      going = is.going;
      rest();
    } else {
      items[is.n] = is.item;
      if (!past) one(is.n);
      rest();
    }
  };
  // when raea's only away for a moment it tries again by itself. Given up, it's asked whether there's still one to follow
  from.onerror = async () => {
    if (from.readyState !== EventSource.CLOSED || from !== events) return;
    const r = await fetch(`api/${which}`).catch(() => undefined);
    if (from !== events) return;
    if (r?.status === 400) open();
    else setTimeout(() => from === events && open(which), 2000);
  };
}
const empty = (i) => i.kind === "it" && !i.text;
/** The first of a run of things done, one after another, which are shown as one. */
function first(n) {
  if (items[n].kind !== "did") return n;
  let from = n;
  for (let k = n - 1; k >= 0 && (items[k].kind === "did" || empty(items[k])); k--)
    if (items[k].kind === "did") from = k;
  return from;
}
function run(from) {
  const all = [];
  for (let k = from; k < items.length && (items[k].kind === "did" || empty(items[k])); k++)
    if (items[k].kind === "did") all.push(items[k]);
  return all;
}
function big(src) {
  $("big").replaceChildren(
    h("img", { src, alt: "Hình phóng to", onclick: () => $("big").close() }),
    key("close", "Đóng hình", () => $("big").close()),
  );
  $("big").showModal();
}
const shot = (f, alt) => {
  const src = `pictures/${id}/${f}`;
  return h(
    "button",
    { type: "button", class: "a-shot", title: "Phóng to", onclick: () => big(src) },
    h("img", { src, alt, loading: "lazy" }),
  );
};
const mark = (state) =>
  state === "now" ? h("i", { class: "a-turning", "aria-hidden": "true" }) : icon(state);
function did(from) {
  const all = run(from),
    now = all.find((d) => d.state === "now"),
    failed = all.filter((d) => d.state === "failed").length,
    says = now
      ? now.text
      : all.length === 1
        ? all[0].text
        : `${all.length} việc đã làm${failed ? `, ${failed} việc không được` : ""}`,
    state = now ? "now" : failed === all.length ? "failed" : "done",
    head = [mark(state), h("span", {}, says)],
    shots = all.filter((d) => d.picture);
  return h(
    "div",
    { class: "a-did" },
    all.length === 1
      ? h("p", {}, head)
      : h(
          "details",
          {},
          h("summary", {}, head),
          h(
            "ul",
            {},
            all.map((d) => h("li", {}, mark(d.state), h("span", {}, d.text))),
          ),
        ),
    shots.length > 0 &&
      h(
        "div",
        { class: "a-shots" },
        shots.map((d) => shot(d.picture, d.text)),
      ),
  );
}
function question(i) {
  const waits = i.answer === undefined,
    simple = i.choices.every((c) => !c.about);
  return h(
    "div",
    { class: waits ? "a-ask a-waits" : "a-ask" },
    h("p", {}, h("b", {}, i.text)),
    i.about && h("p", { class: "a-about" }, i.about),
    waits
      ? h(
          "div",
          { class: simple ? "a-choices" : "a-choices a-long" },
          i.choices.map((c, k) =>
            h(
              "button",
              {
                type: "button",
                class: simple && !k ? "a-do a-first" : "a-do",
                onclick: () => act(`${id}/answer`, { ask: i.id, is: c.name }),
              },
              // how Claude marks the one it would pick, whatever language it's writing in
              h("span", {}, c.name.replace(/ \(Recommended\)$/, " (nên chọn)")),
              c.about && h("small", {}, c.about),
            ),
          ),
        )
      : h("p", { class: "a-answer" }, i.answer.replace(/ \(Recommended\)$/, "") || "Chưa trả lời"),
  );
}
function shown(n) {
  const i = items[n];
  if (i.kind === "me")
    return h(
      "div",
      { class: "a-me" },
      i.pictures &&
        h(
          "div",
          { class: "a-shots" },
          i.pictures.map((f) => shot(f, "Hình bạn gửi")),
        ),
      i.text && h("p", {}, i.text),
      i.seen && h("small", {}, screen(i.seen)),
    );
  if (i.kind === "it") return h("div", { class: "a-it", hidden: !i.text }, words(i.text));
  if (i.kind === "ask") return question(i);
  if (i.kind === "end") return h("p", { class: "a-end" }, i.text);
  return did(n);
}
/** Whether whoever's looking is at the end of it, and so goes on being. */
const atEnd = () => $("talk").scrollHeight - $("talk").scrollTop - $("talk").clientHeight < 60;
const toEnd = () => {
  $("talk").scrollTop = $("talk").scrollHeight;
};
function one(n) {
  const from = first(n),
    end = atEnd() || items[n].kind === "me",
    was = $("talk").querySelector(`[data-n="${from}"]`),
    is = shown(from);
  $("talk").querySelector(".a-empty")?.remove();
  is.dataset.n = from;
  if (was) {
    const unfolded = was.querySelector("details")?.open;
    if (unfolded && is.querySelector("details")) is.querySelector("details").open = true;
    was.replaceWith(is);
  } else $("thinking").before(is);
  if (end) toEnd();
}
/** What there's to press, and whether it's thinking. */
function rest() {
  const last = items.findLast((i) => !empty(i)),
    busy =
      last && ((last.kind === "it" && last.live) || last.kind === "ask" || last.state === "now"),
    end = atEnd(),
    thinks = $("thinking");
  if (thinks) thinks.hidden = !going || !!busy;
  $("title").textContent = past ? "Các cuộc trò chuyện" : title || "Trợ lý";
  $("stop").hidden = !going;
  $("send").hidden = going && !$("text").value.trim() && !pictures.length;
  if (end && !past) toEnd();
}
const SAY = {
  true: ["Dự án này đang tới đâu rồi?", "Xem giúp tôi chỗ đang mở có gì chưa ổn không"],
  false: ["Ở đây đang có những dự án nào?", "Bạn giúp được tôi những việc gì?"],
};
function draw() {
  const kind = `${!!seen()?.project}`;
  $("talk").dataset.kind = kind;
  $("talk").replaceChildren(
    ...(items.length
      ? items.flatMap((i, n) => {
          if (first(n) !== n || empty(i)) return [];
          const e = shown(n);
          e.dataset.n = n;
          return [e];
        })
      : id
        ? []
        : [
            h(
              "div",
              { class: "a-empty" },
              h(
                "p",
                {},
                "Nói điều bạn muốn làm hoặc muốn sửa trong phim. Tôi thấy được trang bạn đang mở.",
              ),
              SAY[kind].map((t) =>
                h("button", { type: "button", class: "a-do", onclick: () => say(t) }, t),
              ),
            ),
          ]),
    h(
      "p",
      { id: "thinking", class: "a-thinking", hidden: true },
      mark("now"),
      h("span", {}, "Đang nghĩ"),
    ),
  );
  rest();
  toEnd();
}
const ago = (t) => {
  const d = new Date(t),
    today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString(
    "vi-VN",
    today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "numeric" },
  );
};
async function earlier() {
  const all = await ask(`talks?${new URLSearchParams({ space: seen()?.space ?? "" })}`).catch(
    wrong,
  );
  if (!all) return;
  past = true;
  $("talk").replaceChildren(
    h(
      "ul",
      { class: "a-past" },
      all.map((t) => {
        const row = h(
            "li",
            {},
            h(
              "button",
              {
                type: "button",
                class: "a-talk",
                "aria-current": t.id === id,
                onclick: () => open(t.id),
              },
              h("span", {}, t.title),
              h("small", {}, t.waits ? "đang đợi bạn" : t.going ? "đang làm" : ago(t.when)),
            ),
          ),
          bin = key("bin", `Xóa "${t.title}"`, async () => {
            if (!bin.dataset.sure) {
              bin.dataset.sure = "";
              bin.replaceChildren("Xóa?");
              bin.onblur = () => {
                delete bin.dataset.sure;
                bin.replaceChildren(icon("bin"));
              };
              return;
            }
            if (!(await act(`${t.id}/remove`))) return;
            if (t.id === id) {
              events?.close();
              id = undefined;
              localStorage.removeItem(LAST);
            }
            row.remove();
          });
        if (!t.going) row.append(bin);
        return row;
      }),
    ),
    ...(all.length ? [] : [h("p", { class: "a-empty" }, "Chưa có cuộc trò chuyện nào.")]),
  );
  $("talk").scrollTop = 0;
  rest();
}

// ---- saying something ----
/** A picture as it's sent: no larger than is looked at anyway. */
async function small(file) {
  const from = await createImageBitmap(file),
    by = Math.min(1, 1568 / Math.max(from.width, from.height)),
    to = h("canvas", { width: Math.round(from.width * by), height: Math.round(from.height * by) }),
    g = to.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, to.width, to.height);
  g.drawImage(from, 0, 0, to.width, to.height);
  return to.toDataURL("image/jpeg", 0.9);
}
async function attach(files) {
  for (const f of [...files].filter((f) => f.type.startsWith("image/")))
    try {
      if (pictures.length < 8) pictures.push(await small(f));
    } catch {
      wrong(new Error(`${f.name} không phải hình đọc được`));
    }
  attached();
}
function attached() {
  $("pictures").replaceChildren(
    ...pictures.map((src, n) =>
      h(
        "button",
        {
          type: "button",
          class: "a-shot",
          title: "Bỏ hình này",
          onclick: () => {
            pictures.splice(n, 1);
            attached();
          },
        },
        h("img", { src, alt: `Hình sẽ gửi ${n + 1}, bấm để bỏ` }),
      ),
    ),
  );
  rest();
}
let sending = false;
async function say(text = $("text").value.trim()) {
  if (sending || (!text && !pictures.length)) return;
  sending = true;
  const was = pictures,
    typed = $("text").value;
  $("text").value = "";
  pictures = [];
  attached();
  try {
    const is = await ask("say", { talk: id, text, pictures: was, seen: seen() });
    if (is.id !== id || past) open(is.id);
  } catch (e) {
    // it's still theirs to send
    $("text").value = typed || text;
    pictures = was;
    attached();
    wrong(e);
  } finally {
    sending = false;
  }
}

$("top").append(
  h("h1", { id: "title" }, "Trợ lý"),
  key("past", "Các cuộc trò chuyện trước", () => (past ? open(id) : earlier())),
  key("add", "Cuộc trò chuyện mới", () => {
    open();
    $("text").focus();
  }),
  key("close", "Đóng trợ lý", () => parent.dispatchEvent(new CustomEvent("raea-plugin-close"))),
);
const files = h("input", {
  type: "file",
  accept: "image/*",
  multiple: true,
  hidden: true,
  onchange: () => {
    attach(files.files);
    files.value = "";
  },
});
$("say").append(
  h("p", { id: "wrong", role: "alert" }),
  h("div", { id: "pictures", class: "a-shots" }),
  h("textarea", {
    id: "text",
    rows: 2,
    placeholder: "Nhắn cho trợ lý",
    "aria-label": "Nhắn cho trợ lý",
    oninput: rest,
    onkeydown: (e) => {
      // Enter while a letter is still being put together, as Vietnamese is typed, belongs to the letter
      if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      say();
    },
    onpaste: (e) => {
      if (![...e.clipboardData.files].some((f) => f.type.startsWith("image/"))) return;
      e.preventDefault();
      attach(e.clipboardData.files);
    },
  }),
  h(
    "div",
    { class: "a-under" },
    files,
    key("picture", "Gửi kèm hình", () => files.click()),
    h("small", { id: "seen" }),
    h(
      "button",
      {
        id: "stop",
        type: "button",
        class: "a-key a-round",
        "aria-label": "Dừng lại",
        title: "Dừng lại",
        hidden: true,
        onclick: () => act(`${id}/stop`),
      },
      icon("stop"),
    ),
    h(
      "button",
      { id: "send", type: "submit", class: "a-key a-round", "aria-label": "Gửi", title: "Gửi" },
      icon("send"),
    ),
  ),
);
$("say").onsubmit = (e) => {
  e.preventDefault();
  say();
};
document.ondragover = (e) => e.preventDefault();
document.ondrop = (e) => {
  e.preventDefault();
  attach(e.dataTransfer.files);
};
// leaving the page isn't losing the conversation
addEventListener("pagehide", () => {
  const from = events;
  events = undefined;
  from?.close();
});
addEventListener("pageshow", (e) => e.persisted && open(id));
open(id);
look();
setInterval(() => document.hidden || look(), 500);
addEventListener(
  "focus",
  () =>
    getSelection()?.isCollapsed && document.activeElement === document.body && $("text").focus(),
);
