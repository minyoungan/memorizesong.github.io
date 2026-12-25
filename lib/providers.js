import { HttpError } from './http.js';

const GENIUS = 'https://genius-song-lyrics1.p.rapidapi.com';
const LRCLIB = 'https://lrclib.net/api';

async function getJson(url, headers) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(9000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${new URL(url).host} responded ${res.status}`);
  return res.json();
}

const geniusHeaders = () => ({ 'x-rapidapi-key': process.env.RAPIDAPI_KEY, 'x-rapidapi-host': new URL(GENIUS).host });
const lrclibHeaders = { 'User-Agent': 'lyrics-client/1.0' };

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function htmlToText(html) {
  return html
    .replace(/<(script|style|iframe)\b[\s\S]*?<\/\1>/gi, '')
    // Genius puts a source newline next to each <br>; blank lines are dropped later.
    .replace(/<br\s*\/?>|<\/(p|div)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (m, e) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
      const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : m;
    });
}

const genius = {
  async search(q) {
    const data = await getJson(`${GENIUS}/search/?q=${encodeURIComponent(q)}&per_page=8`, geniusHeaders());
    return (data?.hits || []).map(({ result: r }) => ({ key: `genius:${r.id}`, title: r.title, artist: r.artist_names }));
  },
  async lyrics(id) {
    const data = await getJson(`${GENIUS}/song/lyrics/?id=${id}`, geniusHeaders());
    const html = data?.lyrics?.lyrics?.body?.html ?? data?.lyrics;
    return typeof html === 'string' ? htmlToText(html) : null;
  },
};

const lrclib = {
  async search(q) {
    const data = await getJson(`${LRCLIB}/search?q=${encodeURIComponent(q)}`, lrclibHeaders);
    const seen = new Set();
    return (data || [])
      .filter((s) => {
        const id = `${s.trackName}|${s.artistName}`.toLowerCase();
        return s.plainLyrics && !seen.has(id) && seen.add(id);
      })
      .slice(0, 8)
      .map((s) => ({ key: `lrclib:${s.id}`, title: s.trackName, artist: s.artistName }));
  },
  async lyrics(id) {
    return (await getJson(`${LRCLIB}/get/${id}`, lrclibHeaders))?.plainLyrics || null;
  },
};

export async function searchSongs(q) {
  for (const provider of process.env.RAPIDAPI_KEY ? [genius, lrclib] : [lrclib]) {
    try {
      const songs = await provider.search(q);
      // Trimmed to the lengths the sync API accepts.
      if (songs.length || provider === lrclib) return songs.map((s) => ({ ...s, title: String(s.title ?? '').slice(0, 300), artist: String(s.artist ?? '').slice(0, 300) }));
    } catch (e) {
      console.error('Search failed', e);
    }
  }
  throw new HttpError(502, 'Song search is unavailable right now. You can still paste lyrics yourself.');
}

export async function getLyrics(key) {
  const [, name, id] = /^(genius|lrclib):(\d{1,12})$/.exec(key) || [];
  if (!name) throw new HttpError(400, 'Unknown song.');
  if (name === 'genius' && !process.env.RAPIDAPI_KEY) throw new HttpError(404, 'This song is no longer available. Search for it again.');
  let text;
  try {
    text = await (name === 'genius' ? genius : lrclib).lyrics(id);
  } catch (e) {
    console.error('Lyrics failed', e);
    throw new HttpError(502, 'Could not load the lyrics. Please try again.');
  }
  if (!text?.trim()) throw new HttpError(404, 'No lyrics found for this song.');
  return text;
}
