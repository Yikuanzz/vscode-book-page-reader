const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

test('TXT keeps original spacing and routes 100 lines per page', async () => {
  const bytes = new TextEncoder().encode(['第一章 航行', '  “前进。”', ...Array(99).fill('后续')].join('\n'));
  const { send, outgoing } = await openReader('/a.txt', bytes);
  await send({ type: 'ready' });
  assert.equal(outgoing.at(-1).count, 2);
  await send({ type: 'page', page: 0 });
  assert.equal(outgoing.at(-1).lines[1], '  “前进。”');
  assert.equal(outgoing.at(-1).lines.length, 100);
  await send({ type: 'page', page: 1 });
  assert.equal(outgoing.at(-1).offset, 100);
  assert.deepEqual(outgoing.at(-1).lines, ['后续']);
  await send({ type: 'page', page: 2 });
  assert.equal(outgoing.at(-1).type, 'error');
});

test('PDF is sent as original binary data and stores its current page', async () => {
  const input = new TextEncoder().encode('%PDF-1.4\n');
  const padded = Uint8Array.from([0, ...input, 0]);
  const { send, outgoing, saved } = await openReader('/a.pdf', padded.subarray(1, -1));
  await send({ type: 'ready' });
  assert.equal(outgoing.at(-1).type, 'pdf');
  assert.deepEqual(new Uint8Array(outgoing.at(-1).bytes), input);
  await send({ type: 'position', page: 3 });
  assert.equal(saved().page, 3);
});

async function openReader(path, bytes) {
  let provider;
  let send;
  let state;
  const outgoing = [];
  const originalLoad = Module._load;
  Module._load = function(name, ...args) {
    if (name !== 'vscode') return originalLoad.call(this, name, ...args);
    return {
      workspace: { fs: { readFile: async () => bytes } },
      Uri: { joinPath: (...parts) => parts.join('/') },
      window: { registerCustomEditorProvider(_, supplied) { provider = supplied; } }
    };
  };
  try {
    delete require.cache[require.resolve('../extension')];
    require('../extension').activate({
      extensionUri: '/extension',
      subscriptions: [],
      workspaceState: { get: (_, fallback) => state ?? fallback, update: (_, value) => { state = value; } }
    });
  } finally {
    Module._load = originalLoad;
  }
  provider.resolveCustomEditor(await provider.openCustomDocument({ path, toString: () => path }), {
    onDidDispose() {},
    webview: {
      cspSource: 'https://webview.test',
      asWebviewUri: String,
      onDidReceiveMessage(handler) { send = handler; },
      postMessage(message) { outgoing.push(message); }
    }
  });
  return { send, outgoing, saved: () => state };
}
