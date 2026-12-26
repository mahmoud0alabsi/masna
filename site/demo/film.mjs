// Films a short walk through the example dashboard for the site: wide and phone, dark and light.
// Needs ffmpeg and playwright-core with Chrome, which the site itself does not: see README.md.
//   node film.mjs http://localhost:4321/masna/demo ../public/film
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const [url, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", args: ["--no-sandbox"] });

async function film(theme, phone) {
  const size = phone ? { width: 390, height: 760 } : { width: 1440, height: 900 };
  const scale = phone ? 2 : 1;
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: scale });
  page.setDefaultTimeout(8000);
  await page.goto(`${url}/p/_/inbox.html?theme=${theme}`);
  await page.waitForTimeout(1800);

  // A pointer to follow: an arrow, or a finger's round mark on a phone.
  await page.evaluate((phone) => {
    const pointer = Object.assign(document.createElement("div"), { id: "pointer" });
    pointer.innerHTML = phone
      ? '<div style="width:34px;height:34px;margin:-17px;border-radius:50%;background:rgba(140,140,140,.45);box-shadow:0 0 0 1px rgba(255,255,255,.5)"></div>'
      : '<svg viewBox="0 0 24 24" width="24"><path d="M4 2l15 11-7 1.2L8 21z" fill="#fff" stroke="#000" stroke-width="1.2"/></svg>';
    pointer.style.cssText =
      "position:fixed;z-index:999;left:0;top:0;pointer-events:none;transition:transform .75s cubic-bezier(.4,.1,.2,1)";
    pointer.style.transform = phone ? "translate(300px,640px)" : "translate(820px,560px)";
    document.documentElement.append(pointer);
  }, phone);

  const session = await page.context().newCDPSession(page);
  const frames = [];
  session.on("Page.screencastFrame", (frame) => {
    frames.push([frame.metadata.timestamp, frame.data]);
    session.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {});
  });
  const started = Date.now();
  await session.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: size.width * scale, maxHeight: size.height * scale });

  const wait = (ms) => page.waitForTimeout(ms);
  const point = async (target, click = true) => {
    const box = await target.boundingBox();
    const x = box.x + Math.min(box.width / 2, 150);
    const y = box.y + box.height * 0.55;
    await page.evaluate(
      ([x, y]) => {
        document.getElementById("pointer").style.transform = `translate(${x}px,${y}px)`;
      },
      [x, y],
    );
    await wait(850);
    if (click) await page.mouse.click(x, y);
  };
  const scroll = (distance, ms) =>
    page.evaluate(
      async ([distance, ms]) => {
        const area =
          [...document.querySelectorAll("*")]
            .filter(
              (el) =>
                /(auto|scroll)/.test(getComputedStyle(el).overflowY) &&
                el.scrollHeight > el.clientHeight + 80 &&
                el.getBoundingClientRect().right > innerWidth * 0.8,
            )
            .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ?? document.scrollingElement;
        const from = area.scrollTop;
        const start = performance.now();
        await new Promise((done) => {
          const step = (now) => {
            const t = Math.min(1, (now - start) / ms);
            area.scrollTop = from + distance * (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2);
            if (t < 1) requestAnimationFrame(step);
            else done();
          };
          requestAnimationFrame(step);
        });
      },
      [distance, ms],
    );

  await wait(1500);
  await point(page.getByText("Let people edit budget limits").first());
  await wait(2200);
  await scroll(phone ? 330 : 420, 1300);
  await wait(1700);
  await point(
    page
      .getByRole("tab", { name: /^Changes/ })
      .or(page.getByRole("button", { name: /^Changes/ }))
      .first(),
  );
  await wait(1300);
  await scroll(500, 1700);
  await wait(900);
  await point(page.getByRole("button", { name: "Approve and merge" }).first(), false);
  await wait(1500);
  await session.send("Page.stopScreencast");
  const seconds = (Date.now() - started) / 1000;
  await page.close();

  const folder = mkdtempSync(join(tmpdir(), "film-"));
  const last = frames.length - 1;
  const list = frames.map(([at, data], i) => {
    const file = join(folder, `${i}.jpg`);
    writeFileSync(file, Buffer.from(data, "base64"));
    const long = i < last ? frames[i + 1][0] - at : Math.max(0.5, seconds - (at - frames[0][0]));
    return `file '${file}'\nduration ${long.toFixed(4)}`;
  });
  writeFileSync(join(folder, "list.txt"), `${list.join("\n")}\nfile '${join(folder, `${last}.jpg`)}'\n`);
  const name = join(out, `${phone ? "phone" : "wide"}-${theme}`);
  const width = phone ? 720 : 1440;
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    join(folder, "list.txt"),
    "-vf",
    `fps=30,scale=${width}:-2`,
    "-c:v",
    "libx264",
    "-crf",
    "24",
    "-preset",
    "slow",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    `${name}.mp4`,
  ]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", join(folder, "0.jpg"), "-vf", `scale=${width}:-2`, "-q:v", "4", `${name}.jpg`]);
  rmSync(folder, { recursive: true });
}

// One at a time: two at once drop frames.
for (const phone of [false, true]) for (const theme of ["dark", "light"]) await film(theme, phone);
await browser.close();
