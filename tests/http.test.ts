import assert from 'node:assert/strict';
import test from 'node:test';
import { readBoundedJson } from '../lib/http.ts';

test('JSON requests enforce content type and real streamed byte limits', async () => {
  const make = (body: string, contentType = 'application/json') => new Request('https://stride.test/api', { method: 'POST', headers: { 'content-type': contentType }, body });
  assert.deepEqual(await readBoundedJson(make('{"value":"é"}'), 20), { value: 'é' });
  await assert.rejects(readBoundedJson(make('{}', 'text/plain'), 20), { status: 415 });
  await assert.rejects(readBoundedJson(make('{"value":"é"}'), 12), { status: 413 });
  await assert.rejects(readBoundedJson(make('{'), 20), { status: 400 });
});

test('oversize chunked bodies cancel before consuming the full upload', async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(32)); },
    cancel() { cancelled = true; },
  });
  const request = new Request('https://stride.test/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit);
  await assert.rejects(readBoundedJson(request, 16), { status: 413 });
  assert.equal(cancelled, true);
});
