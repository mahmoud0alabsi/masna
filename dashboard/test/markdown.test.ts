import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import { markdownOptions, safeUrl } from '../lib/markdown.ts';

const render = (text: string) => renderToStaticMarkup(createElement(ReactMarkdown, markdownOptions, text));

describe('plan markdown', () => {
  it('renders formatting', () => {
    assert.match(render('**bold**'), /<strong>bold<\/strong>/);
    assert.match(render('| a | b |\n|---|---|\n| 1 | 2 |'), /<table>/);
  });
  it('never renders raw HTML', () => {
    const out = render('<script>alert(1)</script>\n\n<b>raw</b> and <img src=x onerror=alert(1)>');
    assert.doesNotMatch(out, /<script/i);
    assert.doesNotMatch(out, /<b>/);
    assert.doesNotMatch(out, /<img/i);
  });
  it('never loads remote images', () => {
    const out = render('![a chart](https://tracker.example/p.png)');
    assert.doesNotMatch(out, /<img/i);
    assert.doesNotMatch(out, /tracker\.example/);
    assert.match(out, /a chart/);
  });
  it('drops unsafe links', () => {
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x']) {
      assert.doesNotMatch(render(`[x](${bad})`), /javascript:|data:|vbscript:/i, bad);
      assert.equal(safeUrl(bad), '');
    }
    assert.match(render('[x](https://example.com/a)'), /href="https:\/\/example.com\/a"/);
    assert.equal(safeUrl('#plan'), '#plan');
    assert.equal(safeUrl('mailto:a@b.c'), 'mailto:a@b.c');
    assert.equal(safeUrl('/p/web/prs/3'), '/p/web/prs/3');
  });
});
