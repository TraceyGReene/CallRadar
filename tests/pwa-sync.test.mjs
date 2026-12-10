import test from 'node:test'; import assert from 'node:assert'; import { readFileSync } from 'node:fs';
test('PWA lifecycle copy matches core', () => {
  assert.strictEqual(readFileSync('apps/cloud/public/lifecycle.js', 'utf8'), readFileSync('packages/core/lifecycle.mjs', 'utf8'));
});
