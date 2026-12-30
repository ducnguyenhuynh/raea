// Puts the plugins in raea's own menu, and shows one's page where raea shows its own. All that's known of raea's page is
// here: a nav.rail with a line called Settings, and a main beside it. Where that's no longer so, the plugins are in a
// corner instead, until this is put right.
const known = async () => (await fetch("/~plugins/list")).json(),
  list = await known(),
  SVG = "http://www.w3.org/2000/svg",
  mine = () => list.find((p) => decodeURIComponent(location.hash) === `#/~${p.at}`);

function line(p) {
  const b = document.createElement("button"),
    middle = document.createElement("span"),
    name = document.createElement("b"),
    svg = document.createElementNS(SVG, "svg"),
    path = document.createElementNS(SVG, "path");
  b.type = "button";
  b.dataset.plugin = p.at;
  b.setAttribute("aria-label", p.name);
  middle.className = "middle";
  name.className = "cut";
  name.textContent = p.name;
  svg.setAttribute("class", "icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute(
    "style",
    "fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round",
  );
  path.setAttribute("d", p.icon);
  svg.append(path);
  middle.append(svg);
  b.append(middle, name);
  b.onclick = () => {
    location.hash = `/~${p.at}`;
  };
  return b;
}
/** How many things wait there for whoever's looking. */
function count(b, p) {
  let n = b.querySelector("[data-waits]");
  if (!p.waits) n?.remove();
  else if (!n) {
    n = document.createElement("span");
    n.dataset.waits = "";
    n.style.cssText =
      "flex:none;min-width:18px;height:18px;margin-left:auto;border-radius:9px;background:var(--main);color:var(--on-main);font:600 11px/18px inherit;font-family:inherit;text-align:center";
    b.append(n);
  }
  // the page is watched for changes, so nothing's written that's there already
  const text = `${p.waits}`,
    says = p.waits ? `${p.name}, ${text} đang đợi bạn` : p.name;
  if (n && p.waits && n.textContent !== text) n.textContent = text;
  if (b.title !== says) b.title = says;
}
function show() {
  const rail = document.querySelector("nav.rail"),
    main = document.querySelector("body > main:not(.guest)"),
    now = mine();
  // somebody who only has a link to one project has no menu, and nothing to do here
  if (!main) return;
  for (const p of list) {
    let b = document.querySelector(`[data-plugin="${p.at}"]`);
    if (!b) {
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
