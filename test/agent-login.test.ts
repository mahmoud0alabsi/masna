import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findToken, loginArgs, loginImage } from '../src/agents/login.ts';
import { agentImageTag } from '../src/agents/stacks.ts';
import type { FactoryConfig } from '../src/config.ts';

const TOKEN = `sk-ant-oat01-${'a1B2_c3-D4'.repeat(8)}`;

describe('masna agent login', () => {
  it('reads the token claude setup-token prints, through colours and line wrapping', () => {
    assert.equal(findToken(`Your OAuth token (valid for 1 year):\n\n${TOKEN}\n\nStore this token securely.`), TOKEN);
    assert.equal(findToken(`\x1b[32m${TOKEN.slice(0, 30)}\r\n${TOKEN.slice(30)}\x1b[39m\n`), TOKEN);
    assert.equal(findToken(`${TOKEN.slice(0, 60)}\r\r\n${TOKEN.slice(60)}\r\r\n\r\r\nStore it`), TOKEN, 'a terminal inside the terminal adds a second \\r');
    assert.equal(findToken('Paste code here if prompted >'), null);
    assert.equal(findToken('sk-ant-oat01-short'), null);
  });

  it('signs in from the first pipeline project\'s agent image, else the default stack\'s', () => {
    const cfg = (projects: FactoryConfig['projects']): FactoryConfig => ({ home: '/tmp/x', deployment: 'individual', projects });
    assert.equal(loginImage(cfg([])), agentImageTag({ stack: 'node' }));
    const py = { id: 'a', host: 'github', repo: 'o/a', apiUrl: '', tokenEnv: 'T', pipeline: true, agent: { stack: 'python' } } as unknown as FactoryConfig['projects'][number];
    assert.equal(loginImage(cfg([py])), agentImageTag({ stack: 'python' }));
  });

  it('mounts nothing from the host and runs as the user', () => {
    const a = loginArgs('masna-agent:node-x', '501:20');
    assert.ok(!a.includes('-v'));
    assert.deepEqual(a.slice(-3), ['masna-agent:node-x', 'claude', 'setup-token']);
    assert.equal(a[a.indexOf('--user') + 1], '501:20');
  });
});
