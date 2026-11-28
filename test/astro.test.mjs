import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// Runs the real Astro CLI on test/astro-fixture, with whichever astro is installed.
const ROOT = fileURLToPath(new URL('./astro-fixture/', import.meta.url));
const DIST = path.join(ROOT, 'dist');
const ASTRO_DIR = new URL('../node_modules/astro/', import.meta.url);
const { version, bin } = JSON.parse(await fs.readFile(new URL('package.json', ASTRO_DIR), 'utf-8'));
// The CLI is astro.js up to Astro 5, bin/astro.mjs since Astro 6.
const ASTRO_BIN = fileURLToPath(new URL(bin.astro, ASTRO_DIR));
// ASTRO_DEV_BACKGROUND=0: Astro 7 detaches `astro dev` when an AI agent runs it, so kill() would miss the server.
const ENV = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', ASTRO_DEV_BACKGROUND: '0', NO_COLOR: '1' };

const NOTE = 'note: "This is a markdown version optimized for LLMs. For the full experience, visit the HTML version."';
const EXPECTED = {
  'index.md': `---\ntitle: "Home"\nsource: "https://example.com/"\n${NOTE}\n---\n\n# Home\n\nRead the [install guide](/guide/install/).`,
  'guide/install.md': `---\ntitle: "Install: step by step"\nsource: "https://example.com/guide/install/"\n${NOTE}\n---\n\n# Install\n\n1.  Run \`npm install\`.\n2.  Add the integration.`,
  '404.md': `---\ntitle: "Not found"\nsource: "https://example.com/404/"\n${NOTE}\n---\n\n# Page not found`,
};

test(`astro ${version} build: a .md per page and llms.txt`, async () => {
  await fs.rm(DIST, { recursive: true, force: true });
  // Spawning process.execPath keeps the Node version running the tests.
  const { stdout } = await promisify(execFile)(process.execPath, [ASTRO_BIN, 'build'], { cwd: ROOT, env: ENV });
  assert.match(stdout, /\[astro-mark-don\] Generated 3 markdown files/);
  assert.match(stdout, /\[astro-mark-don\] Generated llms\.txt \(3 pages\)/);

  const mdFiles = (await fs.readdir(DIST, { recursive: true }))
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => file.endsWith('.md'))
    .sort();
  assert.deepEqual(mdFiles, ['404.md', 'guide/install.md', 'index.md']);
  for (const [file, markdown] of Object.entries(EXPECTED)) {
    assert.equal(await fs.readFile(path.join(DIST, file), 'utf-8'), markdown, file);
  }

  assert.equal(
    await fs.readFile(path.join(DIST, 'llms.txt'), 'utf-8'),
    [
      '# Fixture',
      '',
      '> A small site built by the integration tests.',
      '',
      '## Pages',
      '',
      '- [Home](https://example.com/index.md): The root page.',
      '- [Not found](https://example.com/404.md)',
      '- [Install: step by step](https://example.com/guide/install.md): How to install it.',
      '',
    ].join('\n')
  );
});

test(`astro ${version} dev: serves the .md of a page`, async (t) => {
  const port = await new Promise((resolve, reject) => {
    const server = net.createServer().on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

  const child = spawn(process.execPath, [ASTRO_BIN, 'dev', '--host', '127.0.0.1', '--port', String(port)], {
    cwd: ROOT,
    env: ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const exited = new Promise((resolve) => child.on('exit', resolve));
  t.after(() => {
    child.kill();
    return exited;
  });

  // Wait for the server: retry until it answers or 30 seconds have passed.
  let response;
  for (const deadline = Date.now() + 30_000; Date.now() < deadline; ) {
    if (child.exitCode !== null) break;
    response = await fetch(`http://127.0.0.1:${port}/guide/install.md`).catch(() => null);
    if (response) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(response, `astro dev did not answer:\n${output}`);
  assert.equal(response.status, 200, output);
  assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(await response.text(), EXPECTED['guide/install.md']);
});
