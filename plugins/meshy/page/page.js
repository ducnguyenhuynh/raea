// Designing a character: a picture first, since that's cheap to change, then a model of it, then how it moves, then where
// it's used. Everything that costs says what, on the button that does it.
import { show } from "./viewer.js";

const $ = (id) => document.getElementById(id),
  KIND = { biped: "Đi hai chân", quadruped: "Đi bốn chân", still: "Đồ vật" };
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
let is = { characters: [], workspaces: [], wants: [], purse: { most: 0, spent: 0 }, signed: false },
  account,
  at = location.hash.slice(1),
  /** which picture is looked at, and whether instead of the model */
  picked,
  flat = false,
  bones = false,
  clip,
  /** what's typed or picked and not asked for yet, for each character */
  drafts = {},
  library = { key: "", list: [], wrong: undefined };
const now = () =>
    is.characters.find((c) => c.id === at) ??
    // somebody who comes with nobody in mind may be here for what a film waits for
    is.characters.find((c) => is.wants.some((w) => w.id === c.id)) ??
    is.characters[0],
  draft = (c) =>
    (drafts[c.id] ??= {
      moves: c.moves ?? [],
      height: c.rig?.height ?? 1.5,
      fingers: !!c.rig?.fingers,
    }),
  // as needs() in characters.ts has it
  boned = (c, d) =>
    c.rig &&
    c.rig.of === c.model?.task &&
    c.rig.height === d.height &&
    !c.rig.fingers === !d.fingers,
  shot = (c) => c.pictures.find((p) => p.file === picked) ?? c.pictures.at(-1),
  src = (c, f) => `files/${c.id}/${f}`;

let quiet;
function say(text) {
  $("said").textContent = text;
  clearTimeout(quiet);
  quiet = setTimeout(() => {
    $("said").textContent = "";
  }, 6000);
}
async function ask(path, body, method = body === undefined ? "GET" : "POST") {
  const r = await fetch(`api/${path}`, {
      method,
      ...(body !== undefined && {
        body: body instanceof Blob ? body : JSON.stringify(body),
        headers: { "content-type": body instanceof Blob ? body.type : "application/json" },
      }),
    }),
    a = await r.json();
  if (!r.ok) throw new Error(a.error);
  return a;
}
/** Does something, and shows how things are after it. */
async function act(path, body, method) {
  try {
    const a = await ask(path, body, method);
    take(a);
    later();
    return a;
  } catch (e) {
    say(e.message);
  }
}
let last = "";
function take(a) {
  const before = is;
  is = { ...is, ...a };
  const text = JSON.stringify(is);
  if (text === last) return;
  last = text;
  // what's just been made is what somebody wants to see
  for (const c of is.characters) {
    const was = before.characters.find((x) => x.id === c.id);
    if (!was || c.id !== now()?.id) continue;
    if (c.pictures.length > was.pictures.length) {
      picked = undefined;
      flat = true;
    }
    if (c.model && c.model.version !== was.model?.version) {
      flat = false;
      clip = c.model.clips[0]?.name;
    }
    if ((was.busy && !c.busy) || c.model?.version !== was.model?.version) money();
    // given more by a film meanwhile, what was picked before that isn't what it has
    if (drafts[c.id] && JSON.stringify(c.moves) !== JSON.stringify(was.moves))
      drafts[c.id].moves = c.moves ?? drafts[c.id].moves;
  }
  if (is.signed && !before.signed) money();
  if (!is.signed) account = undefined;
  draw();
}
async function money() {
  if (!is.signed) return;
  try {
    account = await ask("account");
  } catch (e) {
    account = undefined;
    say(e.message);
  }
  draw();
}

/** A button that spends, with what it spends. */
function pay(name, credits, on, off, first = true) {
  const short = account && account.balance < credits;
  return h(
    "button",
    {
      class: first ? "m-do m-first" : "m-do",
      type: "button",
      disabled: off || !is.signed || !account || short,
      title: !is.signed
        ? "Kết nối Meshy trước"
        : short
          ? `Còn ${account.balance} credit, không đủ`
          : undefined,
      onclick: on,
    },
    name,
    account && h("small", {}, `${credits} credit`),
  );
}
function box(title, does, ok) {
  const d = $("ask");
  d.replaceChildren(
    h(
      "form",
      {
        method: "dialog",
        onsubmit: (e) => {
          if (e.submitter?.value === "ok") ok(new FormData(e.target));
        },
      },
      h("h2", {}, title),
      ...does.inside,
      h(
        "div",
        { class: "m-row" },
        // not a submit button: Enter presses the first of those there is
        h("button", { class: "m-do", type: "button", onclick: () => d.close() }, "Thôi"),
        h("button", { class: "m-do m-first", value: "ok" }, does.name),
      ),
    ),
  );
  d.showModal();
}
const fresh = () =>
  box(
    "Nhân vật mới",
    {
      name: "Tạo",
      inside: [
        h(
          "label",
          { class: "m-field" },
          h("span", {}, "Tên"),
          h("input", {
            name: "name",
            required: true,
            maxlength: 80,
            autofocus: true,
            autocomplete: "off",
          }),
        ),
        h(
          "label",
          { class: "m-field" },
          h("span", {}, "Loại"),
          h(
            "select",
            { name: "kind" },
            ...Object.entries(KIND).map(([k, v]) => h("option", { value: k }, v)),
          ),
        ),
      ],
    },
    async (f) => {
      const a = await act("new", { name: f.get("name"), kind: f.get("kind") });
      if (a) go(a.id);
    },
  );
function go(id) {
  at = id;
  picked = clip = undefined;
  flat = false;
  history.replaceState(null, "", `#${id}`);
  draw();
}

function top() {
  const left = h(
      "span",
      { class: "m-soft" },
      account ? `Meshy còn ${account.balance} credit` : "Đã kết nối Meshy",
    ),
    off = h(
      "button",
      { class: "m-do", type: "button", onclick: () => act("logout", {}) },
      "Ngắt Meshy",
    ),
    on = h(
      "button",
      {
        class: "m-do m-first",
        type: "button",
        disabled: is.signing,
        onclick: () => act("login", {}),
      },
      is.signing ? "Đang đợi bạn đồng ý ở tab Meshy" : "Kết nối Meshy",
    );
  $("top").replaceChildren(
    h("h1", {}, "Nhân vật"),
    ...(is.signed ? [left, !is.key && off].filter(Boolean) : [on]),
  );
}
function cast() {
  const c = now();
  $("cast").replaceChildren(
    ...is.characters.map((x) =>
      h(
        "button",
        {
          class: "m-who",
          type: "button",
          "aria-current": x === c && "true",
          onclick: () => go(x.id),
        },
        x.pictures.length ? h("img", { src: src(x, x.pictures.at(-1).file), alt: "" }) : h("i"),
        h(
          "span",
          {},
          x.name,
          h(
            "small",
            {},
            x.busy
              ? x.job.says
              : x.job?.error
                ? "Chưa xong"
                : is.wants.some((w) => w.id === x.id)
                  ? "Có phim đang đợi"
                  : x.moves
                    ? `${x.moves.length} cử động`
                    : x.model?.joints?.length
                      ? "Đã có xương"
                      : x.model
                        ? "Đã có 3D"
                        : x.pictures.length
                          ? "Mới có hình"
                          : "Chưa có hình",
          ),
        ),
      ),
    ),
    h("button", { class: "m-do", type: "button", onclick: fresh }, "Nhân vật mới"),
  );
}
function send(c) {
  const file = h("input", {
    type: "file",
    accept: "image/png,image/jpeg,image/webp",
    onchange: () => file.files[0] && act(`${c.id}/picture`, file.files[0], "PUT"),
  });
  file.click();
}
const typed = (d, key, of) =>
  h("textarea", {
    ...of,
    "data-key": key,
    oninput: (e) => {
      const was = !d[key]?.trim();
      d[key] = e.target.value;
      if (was !== !d[key].trim()) draw();
    },
  });

function pictures(c, d) {
  const p = shot(c),
    prices = account?.prices ?? {},
    words = typed(d, "words", {
      "aria-label": "Tả nhân vật",
      maxlength: 1500,
      placeholder:
        "Vịt giáo sư tròn trịa màu vàng, đeo kính tròn, mặc áo khoác nâu, kiểu hoạt hình 3D",
    }),
    change = typed(d, "change", {
      "aria-label": "Sửa hình đang chọn",
      maxlength: 1500,
      placeholder: "Kính to hơn, bỏ mũ, chân ngắn lại",
    });
  words.value = d.words ?? "";
  change.value = d.change ?? "";
  return h(
    "div",
    { class: "m-step", inert: c.busy },
    h("h2", {}, "Hình mẫu"),
    h("p", {}, "Sửa ở bước này rẻ nhất. Ưng hình rồi hãy dựng 3D."),
    c.pictures.length > 0 &&
      h(
        "div",
        { class: "m-shots" },
        c.pictures.map((x, i) =>
          h(
            "button",
            {
              type: "button",
              "aria-pressed": x === p ? "true" : "false",
              "aria-label": `Hình ${i + 1}`,
              onclick: () => {
                picked = x.file;
                flat = true;
                draw();
              },
            },
            h("img", { src: src(c, x.file), alt: "" }),
          ),
        ),
      ),
    p && h("label", { class: "m-field" }, h("span", {}, "Sửa hình đang chọn"), change),
    p &&
      h(
        "div",
        { class: "m-row" },
        pay(
          "Sửa hình",
          prices.redraw,
          () => {
            act(`${c.id}/draw`, { words: d.change, from: p.file });
            d.change = "";
          },
          !d.change?.trim(),
          false,
        ),
      ),
    h(
      "label",
      { class: "m-field" },
      h("span", {}, p ? "Hoặc vẽ hình khác từ đầu" : "Tả nhân vật"),
      words,
    ),
    h(
      "div",
      { class: "m-row" },
      pay("Vẽ", prices.draw, () => act(`${c.id}/draw`, { words: d.words }), !d.words?.trim(), !p),
      h("button", { class: "m-do", type: "button", onclick: () => send(c) }, "Tải hình lên"),
    ),
  );
}
function solid(c) {
  const p = shot(c),
    done = c.model && c.model.picture === p?.file;
  return h(
    "div",
    { class: "m-step", inert: c.busy || !p },
    h("h2", {}, "Dựng 3D"),
    h(
      "p",
      {},
      c.kind === "biped"
        ? "Hình nên thấy đủ người, tay dang ngang, chân tách nhau, để gắn được xương."
        : c.kind === "quadruped"
          ? "Hình nên thấy đủ bốn chân đang đứng, để gắn được xương."
          : "Hình nên thấy trọn món đồ.",
    ),
    h(
      "div",
      { class: "m-row" },
      pay(
        done ? "Dựng lại từ hình này" : "Dựng từ hình đang chọn",
        account?.prices.model,
        () => {
          const start = () => act(`${c.id}/model`, { picture: p.file });
          if (!c.model) return start();
          box(
            "Dựng lại 3D?",
            {
              name: "Dựng lại",
              inside: [
                h(
                  "p",
                  {},
                  "Model hiện tại sẽ được thay, và phải tập lại cử động. Bản đã đưa vào các space vẫn giữ nguyên cho tới khi bạn bấm Cập nhật.",
                ),
              ],
            },
            start,
          );
        },
        !p,
        !done,
      ),
    ),
    c.model && h("p", {}, `${c.model.triangles.toLocaleString("vi")} tam giác`),
  );
}
/** Bones by themselves: a scene can turn them itself, and what's bought from the library can wait. */
function boning(c, d) {
  const p = account?.prices ?? {},
    has = c.rig && c.rig.of === c.model?.task && c.model.joints?.length,
    same = has && boned(c, d);
  return h(
    "div",
    { class: "m-step", inert: c.busy || !c.model },
    h("h2", {}, "Khớp xương"),
    h(
      "p",
      {},
      has
        ? `Đã có ${c.model.joints.length} khớp. Bấm “Xem xương” ở bên phải để thấy. Phim xoay được từng khớp bằng code, không tốn thêm credit.`
        : "Có xương thì tay gập được, chân bước được. Kèm sẵn cử động đi và chạy.",
    ),
    h(
      "label",
      { class: "m-field" },
      h("span", {}, "Cao bao nhiêu mét"),
      h("input", {
        type: "number",
        min: 0.1,
        max: 100,
        step: 0.1,
        value: d.height,
        "data-key": "height",
        onchange: (e) => {
          d.height = Number(e.target.value);
          draw();
        },
      }),
    ),
    c.kind === "biped" &&
      h(
        "label",
        { class: "m-check" },
        h("input", {
          type: "checkbox",
          checked: d.fingers,
          "data-key": "fingers",
          onchange: (e) => {
            d.fingers = e.target.checked;
            draw();
          },
        }),
        h("span", {}, "Gắn cả xương ngón tay (hợp khi các ngón tách rời nhau)"),
      ),
    has && !same && c.moves?.length > 0 && h("p", {}, "Gắn lại thì phải tập lại các cử động."),
    h(
      "div",
      { class: "m-row" },
      pay(
        has ? "Gắn lại xương" : "Gắn xương",
        p.rig,
        () => act(`${c.id}/rig`, { height: d.height, fingers: d.fingers }),
        same || !(d.height > 0),
        !has,
      ),
    ),
  );
}
let typing;
async function find(c, search) {
  const key = `${c.kind} ${search}`;
  if (library.key === key) return;
  library = { key, list: library.list };
  try {
    const list = await ask(`moves?${new URLSearchParams({ kind: c.kind, search })}`);
    if (library.key === key) library.list = list;
  } catch (e) {
    if (library.key === key) library.wrong = e.message;
  }
  draw();
}
function moving(c, d) {
  const p = account?.prices ?? {},
    kept = boned(c, d),
    has = c.moves ?? [],
    // as needs() in characters.ts has it: only what's new is made, unless one it had is left out
    adds = kept && !c.whole && has.every((a) => d.moves.some((x) => x.id === a.id)),
    fresh = d.moves.length - (adds ? has.length : 0),
    cost = (kept ? 0 : p.rig) + p.move * fresh,
    toggle = (a) => {
      d.moves = d.moves.some((x) => x.id === a.id)
        ? d.moves.filter((x) => x.id !== a.id)
        : fresh < 10
          ? [...d.moves, { id: a.id, name: a.name }]
          : d.moves;
      draw();
    };
  if (is.signed && c.model && !library.key.startsWith(c.kind)) find(c, d.search ?? "");
  return h(
    "div",
    { class: "m-step", inert: c.busy || !c.model },
    h("h2", {}, "Cử động"),
    h(
      "p",
      {},
      c.whole
        ? "Chọn tối đa 10. Nhân vật này không ghép thêm được, nên thêm cái nào cũng phải làm lại cả bộ."
        : "Mỗi lần tối đa 10. Thêm sau chỉ trả tiền cho cái mới, bỏ bớt thì phải làm lại cả bộ.",
    ),
    h("input", {
      type: "search",
      "aria-label": "Tìm cử động",
      placeholder: "Tìm bằng tiếng Anh: walk, wave, talk",
      value: d.search ?? "",
      "data-key": "search",
      oninput: (e) => {
        d.search = e.target.value;
        clearTimeout(typing);
        typing = setTimeout(() => find(c, d.search.trim()), 350);
      },
    }),
    library.wrong && h("p", {}, library.wrong),
    h(
      "div",
      { class: "m-moves", "data-key": "moves" },
      (c.model ? library.list : []).map((a) =>
        h(
          "button",
          {
            type: "button",
            "aria-pressed": d.moves.some((x) => x.id === a.id) ? "true" : "false",
            onclick: () => toggle(a),
          },
          a.look && h("img", { src: a.look, alt: "", loading: "lazy" }),
          a.name,
        ),
      ),
    ),
    d.moves.length > 0 && h("p", {}, `Đã chọn: ${d.moves.map((a) => a.name).join(", ")}`),
    h(
      "div",
      { class: "m-row" },
      pay(
        !kept ? "Gắn xương và tập" : adds && has.length ? "Tập thêm" : "Tập cử động",
        cost,
        () => act(`${c.id}/move`, { height: d.height, fingers: d.fingers, moves: d.moves }),
        !d.moves.length || !(d.height > 0) || !fresh,
      ),
    ),
    h(
      "label",
      { class: "m-field" },
      h("span", {}, "Tự tạo khi phim cần, tối đa bao nhiêu credit mỗi tháng (0 là luôn hỏi bạn)"),
      h("input", {
        type: "number",
        min: 0,
        step: 1,
        value: is.purse.most,
        "data-key": "purse",
        onchange: (e) => act("purse", { most: Math.round(Number(e.target.value)) || 0 }),
      }),
    ),
    is.purse.most > 0 && h("p", {}, `Tháng này đã tự dùng ${is.purse.spent} credit.`),
  );
}
/** What films wait for this one to be given. */
function asked(c) {
  const p = account?.prices ?? {};
  return is.wants
    .filter((w) => w.id === c.id)
    .map((w) => {
      const cost = (w.rig ? p.rig : 0) + p.move * w.moves.length,
        stuck = w.wrong ?? (!c.busy && c.job?.error),
        going = w.yes && !stuck;
      return h(
        "div",
        { class: "m-step m-want" },
        h("h2", {}, `Phim “${w.title}” đang đợi`),
        w.moves.length > 0 &&
          h(
            "ul",
            {},
            w.moves.map((a) => h("li", {}, h("b", {}, a.name), a.why && ` ${a.why}`)),
          ),
        w.rig && h("p", {}, "Nhân vật chưa có xương, nên phải gắn xương trước."),
        !w.moves.length && h("p", {}, "Nhân vật đã có đủ cử động phim này cần."),
        w.unknown.length > 0 &&
          h("p", {}, `Meshy không có: ${w.unknown.join(", ")}. Phim sẽ dùng cái gần nhất.`),
        stuck && h("p", {}, stuck),
        going
          ? h("p", {}, "Đang làm. Xong thì raea tự dựng tiếp.")
          : h(
              "div",
              { class: "m-row" },
              w.moves.length
                ? pay("Tạo cho phim", cost, () => act("want", { key: w.key, yes: true }), c.busy)
                : h(
                    "button",
                    {
                      class: "m-do m-first",
                      type: "button",
                      onclick: () => act("want", { key: w.key, yes: true }),
                    },
                    "Đưa vào phim",
                  ),
              !w.yes &&
                h(
                  "button",
                  {
                    class: "m-do",
                    type: "button",
                    onclick: () => act("want", { key: w.key, yes: false }),
                  },
                  "Dùng cái đang có",
                ),
            ),
      );
    });
}
function use(c) {
  const space = (w, s) => {
    const l = c.links.find((x) => x.root === w.root && x.space === s);
    return h(
      "label",
      { class: "m-tick" },
      h("input", {
        type: "checkbox",
        checked: !!l,
        onchange: (e) => {
          const on = e.target.checked,
            then = () => act(`${c.id}/link`, { root: w.root, space: s, on });
          if (on) return then();
          e.target.checked = true;
          box(
            `Lấy ${c.name} ra khỏi ${s}?`,
            {
              name: "Lấy ra",
              inside: [
                h("p", {}, "Phim nào trong space này đang dùng nhân vật sẽ không dựng được nữa."),
              ],
            },
            then,
          );
        },
      }),
      h("span", {}, s),
      l &&
        l.version !== c.model.version &&
        h(
          "button",
          {
            class: "m-do",
            type: "button",
            onclick: () => act(`${c.id}/link`, { root: w.root, space: s, on: true }),
          },
          "Cập nhật",
        ),
    );
  };
  return h(
    "div",
    { class: "m-step", inert: !c.model || c.busy },
    h("h2", {}, "Dùng nhân vật"),
    h(
      "div",
      { class: "m-row" },
      h("a", { class: "m-do", href: `${src(c, "model.glb")}?save` }, "Tải về (.glb)"),
    ),
    h(
      "p",
      {},
      "Đưa vào space nào thì agent của space đó tự biết nhân vật này để dùng khi dựng phim.",
    ),
    is.workspaces.length
      ? is.workspaces.map((w) =>
          h("div", {}, h("b", {}, w.name), ...w.spaces.map((s) => space(w, s))),
        )
      : h("p", {}, "Chưa thấy workspace nào. Mở raea trên workspace của bạn một lần."),
  );
}
const away = (c) =>
  h(
    "div",
    { class: "m-step", inert: c.busy },
    h(
      "div",
      { class: "m-row" },
      h(
        "button",
        {
          class: "m-do",
          type: "button",
          onclick: () =>
            box(
              `Xóa ${c.name}?`,
              {
                name: "Xóa",
                inside: [
                  h(
                    "p",
                    {},
                    "Nhân vật được chuyển vào thùng rác trong kho. Bản đã đưa vào các space vẫn còn.",
                  ),
                ],
              },
              () => act(`${c.id}/remove`, {}),
            ),
        },
        "Xóa nhân vật",
      ),
    ),
  );
function stage(c) {
  const at = $("stage"),
    parts = [],
    p = c && shot(c),
    solid = c?.model && !flat;
  $("work").classList.toggle("m-empty", !c);
  if (!c)
    parts.push(
      h(
        "div",
        { class: "m-none" },
        h(
          "p",
          {},
          "Tả bằng lời hoặc đưa một hình có sẵn, Meshy dựng thành nhân vật 3D biết cử động, rồi bạn đưa vào phim.",
        ),
        h(
          "button",
          { class: "m-do m-first", type: "button", onclick: fresh },
          "Tạo nhân vật đầu tiên",
        ),
      ),
    );
  else if (!solid && p) parts.push(h("img", { src: src(c, p.file), alt: `Hình của ${c.name}` }));
  else if (!solid)
    parts.push(
      h("p", { class: "m-none" }, "Tả nhân vật rồi bấm Vẽ, hoặc tải lên một hình có sẵn."),
    );
  if (c?.job)
    parts.push(
      h(
        "div",
        { class: c.job.error ? "m-now m-bad" : "m-now" },
        h("span", {}, c.job.error ?? c.job.says),
        c.job.error
          ? !c.job.over &&
              h(
                "button",
                { class: "m-do", type: "button", onclick: () => act(`${c.id}/retry`, {}) },
                "Thử lại",
              )
          : h("progress", { max: 100, value: c.job.progress || undefined }),
      ),
    );
  if (c?.model && p)
    parts.push(
      h(
        "div",
        { class: "m-over" },
        ...(solid ? c.model.clips : []).map((k) =>
          h(
            "button",
            {
              class: "m-do",
              type: "button",
              "aria-pressed": k.name === clip ? "true" : "false",
              onclick: () => {
                clip = k.name === clip ? undefined : k.name;
                draw();
              },
            },
            k.name,
          ),
        ),
        solid &&
          c.model.joints?.length > 0 &&
          h(
            "button",
            {
              class: "m-do",
              type: "button",
              "aria-pressed": bones ? "true" : "false",
              onclick: () => {
                bones = !bones;
                draw();
              },
            },
            "Xem xương",
          ),
        h(
          "button",
          {
            class: "m-do",
            type: "button",
            onclick: () => {
              flat = !flat;
              draw();
            },
          },
          flat ? "Xem 3D" : "Xem hình",
        ),
      ),
    );
  show(at, solid ? `${src(c, "model.glb")}?${c.model.version}` : undefined, clip, say, bones);
  for (const e of [...at.children]) if (e.tagName !== "CANVAS") e.remove();
  at.append(...parts);
}
function draw() {
  const c = now(),
    // what's being typed in stays where it is
    { activeElement: on } = document,
    key = on?.dataset?.key,
    // a box to tick and a number have no place in them
    from = (key && on.selectionStart) ?? undefined,
    down = $("steps").scrollTop,
    along = $("steps").querySelector(".m-moves")?.scrollTop ?? 0;
  top();
  cast();
  $("steps").replaceChildren(
    ...(c
      ? [
          ...asked(c),
          pictures(c, draft(c)),
          solid(c),
          c.kind !== "still" && boning(c, draft(c)),
          c.kind !== "still" && moving(c, draft(c)),
          use(c),
          away(c),
        ].filter(Boolean)
      : []),
  );
  $("steps").scrollTop = down;
  const list = $("steps").querySelector(".m-moves");
  if (list) list.scrollTop = along;
  if (key) {
    const e = $("steps").querySelector(`[data-key="${key}"]`);
    e?.focus({ preventScroll: true });
    if (from !== undefined && e?.setSelectionRange) e.setSelectionRange(from, from);
  }
  stage(c);
}

let next;
/** Looks again soon while something's happening, and now and then when nothing is. */
function later() {
  clearTimeout(next);
  next = setTimeout(
    look,
    is.signing || is.characters.some((c) => c.busy) || is.wants.some((w) => w.yes) ? 1500 : 10_000,
  );
}
async function look() {
  try {
    const a = await ask("");
    if (is.signing && !a.signing && a.wrong) say(a.wrong);
    take(a);
  } catch {
    say("Mất kết nối với cổng plugin. Đang thử lại.");
  }
  later();
}
draw();
look();
