import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";

export interface MimibookRuntime {
  id: string;
  title: string;
  review: Hono;
  coverContextPath: string;
}

export interface MimibookLaunchpadOptions {
  runtimes: readonly MimibookRuntime[];
  reviewWebappRoot: string;
  coverWebappRoot: string;
  liveMode?: boolean;
}

const COOKIE_NAME = "mimibook-book";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

function selectedBookId(request: Request): string | undefined {
  const cookie = request.headers.get("cookie") ?? "";
  for (const item of cookie.split(";")) {
    const [name, ...value] = item.trim().split("=");
    if (name === COOKIE_NAME) return decodeURIComponent(value.join("="));
  }
  return undefined;
}

function rewritePath(request: Request, pathname: string): Request {
  const url = new URL(request.url);
  url.pathname = pathname;
  return new Request(url, request);
}

function dashboardHtml(runtimes: readonly MimibookRuntime[], selected: MimibookRuntime): string {
  const options = runtimes.map((runtime) =>
    `<option value="${escapeHtml(runtime.id)}"${runtime.id === selected.id ? " selected" : ""}>${escapeHtml(runtime.title)}</option>`,
  ).join("");
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='4.70 3.50 110.60 110.60'%3E%3Cg transform='translate(36 34) rotate(-14) scale(1.25)'%3E%3Cpath d='M-11 7C-10 -6 -5 -15 0 -16C5 -15 10 -6 11 7Z' fill='%23fff8ec' stroke='%2346555d' stroke-width='2.6' stroke-linejoin='round' stroke-linecap='round'%3E%3C/path%3E%3Cpath d='M-5.500 5C-5 -3 -2.500 -8 0 -9C2.500 -8 5 -3 5.500 5Z' fill='%23f7c9cc'%3E%3C/path%3E%3C/g%3E%3Cg transform='translate(84 34) rotate(14) scale(1.25)'%3E%3Cpath d='M-11 7C-10 -6 -5 -15 0 -16C5 -15 10 -6 11 7Z' fill='%23fff8ec' stroke='%2346555d' stroke-width='2.6' stroke-linejoin='round' stroke-linecap='round'%3E%3C/path%3E%3Cpath d='M-5.500 5C-5 -3 -2.500 -8 0 -9C2.500 -8 5 -3 5.500 5Z' fill='%23f7c9cc'%3E%3C/path%3E%3C/g%3E%3Cpath d='M20 66C16 34 38 26 60 26S104 34 100 66Z' fill='%23fff8ec' stroke='%2346555d' stroke-width='2.6' stroke-linejoin='round' stroke-linecap='round'%3E%3C/path%3E%3Cpath d='M53 28V37M60 27V41M67 28V37' fill='none' stroke='%23b39be6' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round'%3E%3C/path%3E%3Cg transform='translate(60 51) scale(1.15)'%3E%3Ccircle cx='-12' cy='0' r='5.2' fill='%2346555d'%3E%3C/circle%3E%3Ccircle cx='12' cy='0' r='5.2' fill='%2346555d'%3E%3C/circle%3E%3Ccircle cx='-13.6' cy='-1.8' r='1.9' fill='%23fff'%3E%3C/circle%3E%3Ccircle cx='10.4' cy='-1.8' r='1.9' fill='%23fff'%3E%3C/circle%3E%3Ccircle cx='-10.3' cy='2' r='1' fill='%23fff'%3E%3C/circle%3E%3Ccircle cx='13.7' cy='2' r='1' fill='%23fff'%3E%3C/circle%3E%3Cellipse cx='-19' cy='6.500' rx='4' ry='2.500' fill='%23f3a5ab' opacity='.8'%3E%3C/ellipse%3E%3Cellipse cx='19' cy='6.500' rx='4' ry='2.500' fill='%23f3a5ab' opacity='.8'%3E%3C/ellipse%3E%3Cpath d='M-2.400 3.500H2.400L0 6.200Z' fill='%2346555d' stroke='%2346555d' stroke-linejoin='round'%3E%3C/path%3E%3Cpath d='M0 6V7.500Q-2.500 11 -5.500 8.500M0 7.500Q2.500 11 5.500 8.500' fill='none' stroke='%2346555d' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'%3E%3C/path%3E%3C/g%3E%3Cpath d='M8 64Q36 55 60 67Q84 55 112 64V100Q84 92 60 107Q36 92 8 100Z' fill='%23b39be6' stroke='%2346555d' stroke-width='2.6' stroke-linejoin='round' stroke-linecap='round'%3E%3C/path%3E%3Cpath d='M60 67V106' fill='none' stroke='%2346555d' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'%3E%3C/path%3E%3Cpath d='M22 74Q36 71 48 76M22 85Q36 82 48 87' fill='none' stroke='%23fff' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round'%3E%3C/path%3E%3Cg transform='translate(86 83) scale(1.7)'%3E%3Cpath d='M0 5C-9 -1 -6 -8 -2.500 -7Q0 -6.500 0 -4Q0 -6.500 2.500 -7C6 -8 9 -1 0 5Z' fill='%23f3a9b2' stroke='%2346555d' stroke-width='2.6' stroke-linejoin='round' stroke-linecap='round'%3E%3C/path%3E%3C/g%3E%3C/svg%3E"><title>Mimibook</title><style>
:root{color-scheme:light;--ink:#292724;--muted:#706b63;--paper:#f7f4ee;--card:#fffdf9;--line:#ded8ce;--accent:#db5b42}*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font-family:Inter,ui-sans-serif,system-ui,sans-serif}main{width:min(920px,calc(100% - 32px));margin:0 auto;padding:64px 0}.eyebrow{color:var(--accent);font-weight:750;letter-spacing:.13em;text-transform:uppercase;font-size:.72rem}h1{font-family:Georgia,serif;font-size:clamp(2.7rem,8vw,5.5rem);line-height:.95;margin:18px 0 20px;letter-spacing:-.045em}header p{max-width:620px;color:var(--muted);font-size:1.08rem;line-height:1.6}.picker{display:flex;gap:12px;align-items:end;margin:44px 0 24px}.picker label{display:grid;gap:8px;flex:1;font-size:.82rem;font-weight:700}.picker select,.picker button{min-height:48px;border:1px solid var(--line);border-radius:12px;background:var(--card);padding:0 14px;font:inherit}.picker button{background:var(--ink);color:white;border-color:var(--ink);cursor:pointer}.tools{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.tool{display:flex;min-height:220px;flex-direction:column;padding:26px;border:1px solid var(--line);border-radius:18px;background:var(--card);color:inherit;text-decoration:none;box-shadow:0 12px 34px rgba(55,48,40,.06)}.tool:hover{border-color:#bdb4a6;transform:translateY(-2px)}.tool small{color:var(--accent);font-weight:750}.tool h2{font:700 1.7rem/1.1 Georgia,serif;margin:28px 0 12px}.tool p{color:var(--muted);line-height:1.55;margin:0}.tool span{margin-top:auto;font-weight:750}footer{margin-top:28px;color:var(--muted);font-size:.82rem}@media(max-width:640px){main{padding-top:38px}.tools{grid-template-columns:1fr}.picker{align-items:stretch;flex-direction:column}.picker button{width:100%}}
</style></head><body><main><header><div class="eyebrow">Atelier éditorial</div><h1>Mimibook</h1><p>Un point d’entrée simple pour choisir un livre, relire sa mise en page ou travailler sa couverture. Les deux outils réutilisent le même projet déclaratif.</p></header>
<form class="picker" method="post" action="/__select-book"><label>Livre actif<select name="book">${options}</select></label><button type="submit">Choisir</button></form>
<section class="tools" aria-label="Outils"><a class="tool" href="/review"><small>01 · Relire</small><h2>PDF Review</h2><p>Lire le PDF, annoter, discuter du passage visible et reconstruire le rendu.</p><span>Ouvrir la revue →</span></a><a class="tool" href="/cover"><small>02 · Composer</small><h2>Book Cover</h2><p>Ajuster la couverture depuis les panneaux, assets et mesures du livre sélectionné.</p><span>Ouvrir la couverture →</span></a></section>
<footer>Livre actif : ${escapeHtml(selected.title)}</footer></main></body></html>`;
}

export function createMimibookLaunchpad(options: MimibookLaunchpadOptions): Hono {
  if (options.runtimes.length === 0) throw new Error("Mimibook requires at least one compiled book runtime.");
  const app = new Hono();
  const byId = new Map(options.runtimes.map((runtime) => [runtime.id, runtime]));
  const runtimeFor = (request: Request) => byId.get(selectedBookId(request) ?? "") ?? options.runtimes[0]!;

  app.get("/__health", (context) => context.json({
    status: "ok",
    service: "mimibook",
    mode: options.liveMode ? "live" : "static",
    books: options.runtimes.map(({ id, title }) => ({ id, title })),
  }));

  app.post("/__select-book", async (context) => {
    const body = await context.req.parseBody();
    const id = typeof body.book === "string" ? body.book : "";
    if (!byId.has(id)) return context.text("Unknown book", 400);
    context.header("Set-Cookie", `${COOKIE_NAME}=${encodeURIComponent(id)}; Path=/; SameSite=Lax; HttpOnly`);
    return context.redirect("/", 303);
  });

  app.get("/", (context) => context.html(dashboardHtml(options.runtimes, runtimeFor(context.req.raw))));

  app.get("/review", (context) => options.liveMode
    ? context.redirect("/review/", 307)
    : runtimeFor(context.req.raw).review.fetch(rewritePath(context.req.raw, "/")));
  app.get("/review/", (context) => options.liveMode
    ? context.text("Mimibook live proxy must route /review/ to the PDF Review Vite server.", 502)
    : runtimeFor(context.req.raw).review.fetch(rewritePath(context.req.raw, "/")));

  for (const path of ["/__chat", "/__chat-capabilities", "/__build-status", "/__rebuild", "/__review/*", "/public/*", "/legacy/*", "/assets/*"]) {
    app.all(path, (context) => runtimeFor(context.req.raw).review.fetch(context.req.raw));
  }

  app.get("/__cover-context", async (context) => {
    try {
      const payload = await readFile(runtimeFor(context.req.raw).coverContextPath, "utf8");
      context.header("Cache-Control", "no-store");
      return context.body(payload, 200, { "Content-Type": "application/json; charset=utf-8" });
    } catch {
      return context.json({ error: "cover_context_unavailable" }, 503);
    }
  });

  if (options.liveMode) {
    app.get("/cover", (context) => context.redirect("/cover/", 307));
    app.get("/cover/", (context) => context.text(
      "Mimibook live proxy must route /cover/ to the Book Cover Vite server.",
      502,
    ));
  } else {
    app.use("/cover-assets/assets/*", serveStatic({
      root: join(options.coverWebappRoot, "assets"),
      rewriteRequestPath: (path) => path.replace(/^\/cover-assets\/assets/, ""),
    }));
    app.get("/cover", async (context) => {
      try {
        return context.html(await readFile(join(options.coverWebappRoot, "index.html"), "utf8"));
      } catch {
        return context.text("Not Found", 404);
      }
    });
  }

  return app;
}
