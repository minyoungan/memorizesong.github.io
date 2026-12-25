import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { getLyrics, htmlToText, searchSongs } from '../lib/providers.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete process.env.RAPIDAPI_KEY; });

test('converts lyrics HTML to plain text', () => {
  assert.equal(htmlToText('<p>I&#x27;m <a href="x">here</a><br>\nyou &amp; me</p><script>bad()</script>'), "I'm here\n\nyou & me\n");
  assert.equal(htmlToText('&lt;b&gt; &bogus; &#99999999;'), '<b> &bogus; &#99999999;');
});

test('uses LRCLIB without a key, skipping duplicates and instrumentals', async () => {
  globalThis.fetch = async (url) => {
    assert.match(String(url), /^https:\/\/lrclib\.net\/api\/search\?q=a%20b$/);
    return Response.json([
      { id: 1, trackName: 'Song', artistName: 'A', plainLyrics: 'x' },
      { id: 2, trackName: 'song', artistName: 'a', plainLyrics: 'x' },
      { id: 3, trackName: 'Inst', artistName: 'A', plainLyrics: null }]);
  };
  assert.deepEqual(await searchSongs('a b'), [{ key: 'lrclib:1', title: 'Song', artist: 'A' }]);
});

test('falls back to LRCLIB when Genius fails', async () => {
  process.env.RAPIDAPI_KEY = 'k';
  globalThis.fetch = async (url) => (String(url).includes('rapidapi')
    ? new Response('', { status: 429 }) : Response.json([{ id: 9, trackName: 'T', artistName: 'A', plainLyrics: 'x' }]));
  assert.equal((await searchSongs('tt'))[0].key, 'lrclib:9');
});

test('rejects unknown keys and reports missing or failing lyrics', async () => {
  await assert.rejects(getLyrics('lrclib:../x'), { status: 400 });
  globalThis.fetch = async () => new Response('', { status: 404 });
  await assert.rejects(getLyrics('lrclib:1'), { status: 404 });
  globalThis.fetch = async () => { throw new Error('down'); };
  await assert.rejects(getLyrics('lrclib:1'), { status: 502 });
});
