// Runs the visual check's measuring code in a real browser, on small pages. Skipped where no Chrome is installed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
// @ts-expect-error plain JavaScript on purpose: it runs inside the page.
import { measure } from '../src/proof/measure.mjs';

const CHROME = [
  process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/opt/pw-browsers/chromium',
].find((p) => p && fs.existsSync(p));

const CSS = `
  body { margin: 0; font: 16px sans-serif; background: #fff; }
  .panel { width: 360px; border: 1px solid #999; padding: 16px; background: #fafafa; }
  .row { display: flex; gap: 8px; } input { width: 170px; flex-shrink: 0; }`;

/** Measures each body on its own page, all in one browser start. */
function measureAll(bodies: Record<string, string>): Record<string, { kind: string; what: string; box: string; over: number }[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-measure-'));
  const pages = Object.entries(bodies).map(([name, body]) => [name, `<!doctype html><style>${CSS}</style>${body}`]);
  const html = `<!doctype html><pre id="out"></pre><script>
    const measure = ${measure.toString().replaceAll('</', '<\\/')};
    const out = {};
    for (const [name, page] of ${JSON.stringify(pages).replaceAll('</', '<\\/')}) {
      const f = document.createElement('iframe');
      f.width = 800; f.height = 600;
      document.body.append(f);
      const d = f.contentDocument;
      d.open(); d.write(page); d.close();
      out[name] = f.contentWindow.eval('(' + measure + ')()');
    }
    document.getElementById('out').textContent = 'RESULT' + btoa(unescape(encodeURIComponent(JSON.stringify(out)))) + 'END';
  </script>`;
  const file = path.join(dir, 'page.html');
  fs.writeFileSync(file, html);
  const dom = execFileSync(CHROME!, ['--headless=new', '--no-sandbox', '--disable-gpu', `--user-data-dir=${path.join(dir, 'profile')}`, '--dump-dom', `file://${file}`], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(Buffer.from(/RESULT([A-Za-z0-9+/=]+)END/.exec(dom)![1], 'base64').toString('utf8'));
}

describe('visual check: measuring', { skip: CHROME ? false : 'no Chrome on this machine' }, () => {
  it('finds what a person would see as broken, and leaves alone what is on purpose', () => {
    const form = (style = '') => `<section class="panel" style="${style}"><form class="row"><input aria-label="Name"><input aria-label="Deadline"><button>Save</button><button>Cancel</button></form></section>`;
    const r = measureAll({
      fits: '<section class="panel"><div class="row"><button>Save</button><button>Cancel</button></div></section>',
      sticksOut: form(),
      cutOff: form('overflow: hidden'),
      textCut: '<div style="width: 80px; overflow: hidden; white-space: nowrap">Holiday in the mountains</div>',
      ellipsis: '<div style="width: 80px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">Holiday in the mountains</div>',
      scrolls: form('overflow-x: auto'),
      pageScrolls: '<div style="width: 1200px">wide <button style="margin-left: 1000px">Far</button></div>',
      popover: '<section class="panel" style="position: relative"><button style="position: absolute; right: -20px">x</button></section>',
      carousel: '<div style="width: 300px; overflow: hidden"><div style="transform: translateX(-150px); display: flex; width: 900px"><button style="width: 300px">One</button><button style="width: 300px">Two</button></div></div>',
      screenReaderOnly: '<span style="position: absolute; width: 1px; height: 1px; overflow: hidden; white-space: nowrap">Only for screen readers</span>',
      hidden: `<div style="display: none">${form()}</div>`,
    });
    const names = (k: string) => r[k].map((p) => `${p.kind} ${p.what}`);
    assert.ok(names('sticksOut').includes('sticks-out button "Cancel"'), JSON.stringify(r.sticksOut));
    assert.equal(r.sticksOut.find((p) => p.what === 'button "Cancel"')!.box, 'section.panel');
    assert.ok(names('cutOff').includes('cut-off button "Cancel"'), JSON.stringify(r.cutOff));
    assert.deepEqual(names('textCut'), ['cut-off div "Holiday in the mountains"']);
    assert.deepEqual(names('pageScrolls'), ['page-scrolls button "Far"']);
    for (const ok of ['fits', 'ellipsis', 'scrolls', 'popover', 'carousel', 'screenReaderOnly', 'hidden']) assert.deepEqual(r[ok], [], ok);
  });
});
