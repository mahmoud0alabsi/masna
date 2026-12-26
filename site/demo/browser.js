// Runs before the dashboard on the site's example page. It answers the dashboard's requests from
// the recording, remembers what the visitor does with the three waiting tasks, and keeps every
// link inside the example. build.ts fills in %BASE% and %NOW% and puts this in the page's head.
(() => {
  const BASE = "%BASE%";
  const recording = fetch(`${BASE}/answers.json`).then((r) => r.json());

  // Which page this is, such as ?at=/p/budget-app/tasks/6 on p/_/tasks/_.html. The app reads it from the address.
  const asked = new URLSearchParams(location.search);
  history.replaceState(null, "", BASE + (asked.get("at") ?? "/p/budget-app/inbox"));

  // The app also changes the address by itself, without the path the site puts it below.
  for (const change of ["pushState", "replaceState"]) {
    const real = history[change];
    history[change] = function (state, title, to) {
      const url = to == null ? null : new URL(to, location.href);
      if (url && url.pathname !== BASE && !url.pathname.startsWith(`${BASE}/`)) url.pathname = BASE + url.pathname;
      return real.call(this, state, title, url ? url.href : to);
    };
  }

  const setTheme = (name) => {
    try { localStorage.setItem("sf-theme", name); } catch {}
    document.documentElement.dataset.theme = name;
  };
  setTheme(asked.get("theme") === "light" ? "light" : "dark");

  // The example always happens at the moment it was recorded, so "2 min ago" stays true.
  const RealDate = Date;
  const opened = RealDate.now();
  const recordedAt = %NOW%;
  const now = () => recordedAt + (RealDate.now() - opened);
  window.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now()])); }
    static now() { return now(); }
  };

  // What the visitor has done with tasks 5, 6 and 7, in the order record.ts lists the choices.
  const did = [0, 0, 0];
  const done = (task, choice) => { did[task - 5] = choice; };
  const actions = [
    [/^projects\/budget-app\/prs\/42\/merge$/, () => done(5, 1)],
    [/^projects\/budget-app\/prs\/44\/merge$/, () => done(6, 1)],
    [/^tasks\/5\/(send-back|findings\/fix)$/, () => done(5, 2)],
    [/^tasks\/6\/(send-back|findings\/fix)$/, () => done(6, 2)],
    [/^tasks\/7\/approve$/, () => done(7, 1)],
    [/^tasks\/7\/revise$/, () => done(7, 2)],
  ];

  const answer = (status, body) => new Response(body, { status, headers: { "content-type": "application/json" } });
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const listeners = new Set();

  const api = async (path, method) => {
    if (method === "POST") {
      await pause(500);
      const action = actions.find(([pattern]) => pattern.test(path));
      if (!action) return answer(409, JSON.stringify({ ok: false, status: 409, error: "This is an example, so that button does nothing here. It works once Masna runs on your computer." }));
      action[1]();
      setTimeout(() => listeners.forEach((tell) => tell()), 700);
      return answer(200, JSON.stringify({ ok: true, status: 200 }));
    }
    const { answers, bodies } = await recording;
    const known = answers[path] ?? answers[path.split("?")[0]];
    const body = Array.isArray(known) ? known[did[0] * 9 + did[1] * 3 + did[2]] : known;
    return body == null ? answer(404, '{"error":"not found"}') : answer(200, bodies[body]);
  };

  const realFetch = window.fetch;
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin === location.origin && url.pathname.startsWith("/api/")) {
      return api(url.pathname.slice(5) + url.search, init?.method ?? "GET");
    }
    // Before it opens a page, the app asks whether the address leads somewhere else. It never does here.
    if (init?.method === "HEAD" && url.pathname.startsWith(`${BASE}/`)) {
      return Promise.resolve(Object.defineProperty(new Response(null, { headers: { "content-type": "text/html" } }), "url", { value: url.href }));
    }
    // Pages with an id in the address are exported once, under "_".
    if (url.pathname.startsWith(`${BASE}/p/`)) {
      const asked = url.href;
      url.pathname = url.pathname.replace(`${BASE}/p/budget-app`, `${BASE}/p/_`).replace(/\/(tasks|prs)\/\d+/, "/$1/_");
      // The app takes its address from the answer, so the answer has to keep the one it asked for.
      return realFetch(url, init).then((r) => Object.defineProperties(r, { url: { value: asked }, redirected: { value: false } }));
    }
    return realFetch(input, init);
  };

  // The live stream: it only says that something changed after the visitor did something.
  window.EventSource = class {
    readyState = 1;
    addEventListener(type, run) {
      if (type === "open") setTimeout(() => run({}));
      if (type === "change") listeners.add(() => run({ data: '{"type":"task","project":null}' }));
    }
    close() {}
  };

  // The example's pull requests are not on GitHub.
  const say = (text) => {
    document.getElementById("example-note")?.remove();
    const note = Object.assign(document.createElement("p"), { id: "example-note", textContent: text });
    note.setAttribute("role", "status");
    note.style.cssText = "position:fixed;left:50%;bottom:76px;transform:translateX(-50%);z-index:99;margin:0;padding:10px 16px;border-radius:10px;font-size:13px;background:var(--ink);color:var(--bg);max-width:90vw";
    document.body.append(note);
    setTimeout(() => note.remove(), 4000);
  };
  addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]");
    if (!link || !link.href.startsWith("https://github.com/you/")) return;
    event.preventDefault();
    say("This is an example project, so there is no pull request on GitHub to open.");
  }, true);

  // The site shows its film until the first page is drawn.
  const drawn = setInterval(() => {
    if (!document.querySelector("main h1, main h2") || !document.body.innerText.includes("budget-app")) return;
    clearInterval(drawn);
    parent.postMessage({ demo: "ready" }, "*");
  }, 60);

  addEventListener("message", (event) => {
    if (event.source === parent && event.data?.theme) setTheme(event.data.theme === "light" ? "light" : "dark");
  });
})();
