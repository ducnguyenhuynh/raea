// Puts the plugins in raea's own menu, and shows one's page where raea shows its own. One that stands beside raea's page
// has a round button over it instead, which can be dragged out of the way. All that's known of raea's page is here: a
// nav.rail with a line called Settings, and a main beside it. Where that's no longer so, the plugins are in a corner
// instead, until this is put right.
const known = async () => (await fetch("/~plugins/list")).json(),
  list = await known(),
  SVG = "http://www.w3.org/2000/svg",
  mine = () => list.find((p) => !p.beside && decodeURIComponent(location.hash) === `#/~${p.at}`),
  /** which plugin's page stands beside raea's, kept for the next time */
  SIDE = "raea-plugin-beside",
  side = () => list.find((p) => p.beside && p.at === localStorage.getItem(SIDE)),
  /** where its round button was dragged to: how much of the window is right of it and under it, from 0 to 1 */
  PLACE = "raea-plugin-place",
  SIZE = 52;

function button(p) {
  const b = document.createElement("button");
  b.type = "button";
  b.dataset.plugin = p.at;
  b.setAttribute("aria-label", p.name);
  return b;
}
function icon(p) {
  const svg = document.createElementNS(SVG, "svg"),
    path = document.createElementNS(SVG, "path");
  svg.setAttribute("class", "icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute(
    "style",
    "fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round",
  );
  path.setAttribute("d", p.icon);
  svg.append(path);
  return svg;
}
/** Its line in raea's menu. */
function line(p) {
  const b = button(p),
    middle = document.createElement("span"),
    name = document.createElement("b");
  middle.className = "middle";
  name.className = "cut";
  name.textContent = p.name;
  middle.append(icon(p));
  b.append(middle, name);
  b.onclick = () => {
    location.hash = `/~${p.at}`;
  };
  return b;
}
/** Its round button over raea's page, for one that stands beside it. */
function round(p) {
  const b = button(p),
    svg = icon(p);
  b.dataset.pluginRound = "";
  b.style.cssText = `position:fixed;z-index:7;display:grid;place-items:center;width:${SIZE}px;height:${SIZE}px;padding:0;border:0;border-radius:50%;background:var(--main);color:var(--on-main);box-shadow:var(--float);cursor:pointer;touch-action:none;user-select:none`;
  svg.style.width = svg.style.height = "24px";
  b.append(svg);
  put(b, kept());
  let from, moved;
  b.onpointerdown = (e) => {
    if (e.button) return;
    const { left, top } = b.getBoundingClientRect();
    from = { x: e.clientX, y: e.clientY, left, top };
    moved = undefined;
    b.setPointerCapture(e.pointerId);
  };
  b.onpointermove = (e) => {
    if (!from) return;
    const x = e.clientX - from.x,
      y = e.clientY - from.y;
    // a hand that shakes a little is still pressing it
    if (!moved && Math.hypot(x, y) < 5) return;
    const part = (left, of) => Math.min(1, Math.max(0, 1 - (left - 8) / (of - SIZE - 16)));
    moved = [part(from.left + x, innerWidth), part(from.top + y, innerHeight)];
    put(b, moved);
  };
  b.onpointerup = () => {
    if (moved) localStorage.setItem(PLACE, JSON.stringify(moved));
    from = undefined;
  };
  b.onpointercancel = () => {
    if (moved) put(b, kept());
    from = moved = undefined;
  };
  b.onclick = () => {
    // that was the end of a drag. A key pressed later is no part of it
    if (moved) {
      moved = undefined;
      return;
    }
    localStorage.setItem(SIDE, p.at);
    show();
    // it's opened to be written in. When it's only there again after a reload, the keyboard stays raea's
    const frame = document.querySelector("iframe[data-plugin-beside]");
    frame?.addEventListener("load", () => frame.contentWindow.focus(), { once: true });
  };
  return b;
}
function kept() {
  try {
    const at = JSON.parse(localStorage.getItem(PLACE));
    if (at.length === 2 && at.every((n) => n >= 0 && n <= 1)) return at;
  } catch {}
}
/** Puts it where it was dragged to, in a window of any size, or else over the line that raea has for a comment. */
function put(b, at) {
  const [right, bottom] = at
    ? [
        `calc(8px + ${at[0]} * (100vw - ${SIZE + 16}px))`,
        `calc(8px + ${at[1]} * (100dvh - ${SIZE + 16}px))`,
      ]
    : ["24px", "96px"];
  Object.assign(b.style, { right, bottom });
}
function shut() {
  const was = side();
  localStorage.removeItem(SIDE);
  show();
  // the keyboard goes back to what opened it
  if (was) document.querySelector(`[data-plugin="${was.at}"]`)?.focus({ preventScroll: true });
}
/** A plugin that stands beside raea's page, which makes room for it where there's any to make. */
function beside(p, like) {
  let frame = document.querySelector("iframe[data-plugin-beside]");
  if (frame && frame.dataset.pluginBeside !== p?.at) {
    frame.remove();
    frame = null;
  }
  if (!p) return;
  if (!frame) {
    frame = document.createElement("iframe");
    frame.dataset.pluginBeside = p.at;
    frame.title = p.name;
    frame.src = `/~${p.at}/`;
    document.body.append(frame);
  }
  const { borderRadius, boxShadow } = getComputedStyle(like),
    over = innerWidth < 1100;
  Object.assign(frame.style, {
    position: over ? "fixed" : "static",
    inset: over ? "8px 8px 8px auto" : "",
    zIndex: over ? 8 : "",
    flex: "none",
    order: 9,
    width: "min(384px, calc(100vw - 16px))",
    height: "calc(100dvh - 16px)",
    margin: over ? 0 : "8px 8px 8px 0",
    border: 0,
    borderRadius,
    boxShadow: over ? "var(--float)" : boxShadow,
    background: "var(--page)",
  });
}
/** How many things wait there for whoever's looking. */
function count(b, p) {
  let n = b.querySelector("[data-waits]");
  if (!p.waits) n?.remove();
  else if (!n) {
    n = document.createElement("span");
    n.dataset.waits = "";
    n.style.cssText = `flex:none;min-width:18px;height:18px;margin-left:auto;border-radius:9px;background:var(${p.beside ? "--you" : "--main"});color:${p.beside ? "#fff" : "var(--on-main)"};font:600 11px/18px inherit;font-family:inherit;text-align:center`;
    b.append(n);
  }
  // on a round button, and in a folded menu, there's only the icon to put it on
  const place = p.beside || b.closest(".rail:not(.open)") ? "absolute" : "static";
  if (n && p.waits && n.style.position !== place)
    Object.assign(n.style, { position: place, top: "-2px", right: p.beside ? "-2px" : "-6px" });
  // the page is watched for changes, so nothing's written that's there already
  const text = `${p.waits}`,
    name = p.beside ? `${p.name} (kéo để dời chỗ)` : p.name,
    says = p.waits ? `${p.name}, ${text} đang đợi bạn` : name;
  if (n && p.waits && n.textContent !== text) n.textContent = text;
  if (b.title !== says) b.title = says;
}
function show() {
  const rail = document.querySelector("nav.rail"),
    main = document.querySelector("body > main:not(.guest)"),
    now = mine();
  // somebody who only has a link to one project has no menu, and nothing to do here
  if (!main) return;
  beside(side(), main);
  for (const p of list) {
    let b = document.querySelector(`[data-plugin="${p.at}"]`);
    if (!b && p.beside) {
      b = round(p);
      document.body.append(b);
    } else if (!b) {
      b = line(p);
      const before = rail?.querySelector(':scope > button[aria-label="Settings"]');
      if (before) before.before(b);
      else if (rail) rail.append(b);
      else {
        b.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:9";
        document.body.append(b);
      }
    }
    count(b, p);
    // its page has a cross of its own to close it
    if (p.beside) b.style.display = side() === p ? "none" : "grid";
    if (p === now) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
  let frame = document.querySelector("iframe[data-plugin-page]");
  if (frame && frame.dataset.pluginPage !== now?.at) {
    frame.remove();
    frame = null;
  }
  if (now && !frame) {
    frame = document.createElement("iframe");
    frame.dataset.pluginPage = now.at;
    frame.title = now.name;
    frame.src = `/~${now.at}/`;
    document.body.append(frame);
  }
  // raea's own page stays as it was underneath, out of sight and out of the keyboard's way
  main.style.visibility = frame ? "hidden" : "";
  if (frame) {
    const { left, top, width, height } = main.getBoundingClientRect(),
      { borderRadius, boxShadow } = getComputedStyle(main);
    Object.assign(frame.style, {
      position: "fixed",
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
      border: 0,
      borderRadius,
      boxShadow,
      background: "var(--page)",
    });
  }
}
let asked = false;
const soon = () => {
  if (asked) return;
  asked = true;
  requestAnimationFrame(() => {
    asked = false;
    show();
  });
};
addEventListener("hashchange", soon);
addEventListener("raea-plugin-close", shut);
new MutationObserver(soon).observe(document.body, { childList: true, subtree: true });
new ResizeObserver(soon).observe(document.body);
// the menu folds and unfolds over a moment, and moves the page with it
document.addEventListener("transitionend", soon);
soon();
setInterval(async () => {
  if (document.hidden) return;
  try {
    for (const p of await known()) Object.assign(list.find((x) => x.at === p.at) ?? {}, p);
    soon();
  } catch {} // it's being started again
}, 10_000);
