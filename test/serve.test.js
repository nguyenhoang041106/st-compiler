import test from 'node:test';
import assert from 'node:assert/strict';
import { serve } from '../tools/serve.mjs';

test('the local server serves the page and keeps hidden files to itself', async () => {
  const server = await serve(0);
  const get = async (path) => (await fetch(`http://127.0.0.1:${server.address().port}${path}`)).status;
  try {
    assert.equal(await get('/'), 200);
    assert.equal(await get('/.git/config'), 404);
    assert.equal(await get('/%2egit/HEAD'), 404);
    assert.equal(await get('/.github/workflows/test.yml'), 404);
  } finally {
    server.close();
  }
});
