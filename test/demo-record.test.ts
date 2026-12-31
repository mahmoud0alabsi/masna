// The example project's recorder runs in `npm run dashboard:build`, on Windows too.
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { clock, hideHome } from '../site/demo/record.ts';

describe('example recorder', () => {
  it('preloads the clock by file URL: Windows reads a plain "D:\\..." as a URL of scheme "d:"', () => {
    const preload = clock[clock.indexOf('--import') + 1]!;
    assert.equal(new URL(preload).protocol, 'file:');
    assert.equal(path.basename(new URL(preload).pathname), 'clock.ts');
  });

  it('leaves the folder it recorded in out of an answer, backslashes and all', () => {
    const home = 'C:\\Users\\sam\\Temp\\masna-demo-1';
    assert.equal(hideHome(JSON.stringify({ dir: `${home}\\projects` }), home), JSON.stringify({ dir: '~/.masna\\projects' }));
    assert.equal(hideHome('{"dir":"/tmp/masna-demo-1/projects"}', '/tmp/masna-demo-1'), '{"dir":"~/.masna/projects"}');
  });
});
