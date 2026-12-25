// Translations come straight from MyMemory in the browser: it needs no key, and its free
// daily limit is per IP address, so each visitor gets their own allowance.

const decode = (s) => new DOMParser().parseFromString(s, 'text/html').documentElement.textContent;

const cacheKeyOf = (songKey, source, target) => `tr:${songKey}:${source}:${target}`;

// Returns { lineKey: text } for whatever has been translated on this device.
export function cachedTranslations(songKey, source, target) {
  try { return JSON.parse(localStorage.getItem(cacheKeyOf(songKey, source, target))) || {}; } catch { return {}; }
}

export async function translateSong({ songKey, lines, source, target, onLine, onLimit, signal }) {
  const cacheKey = cacheKeyOf(songKey, source, target);
  const cache = cachedTranslations(songKey, source, target);
  const todo = new Map();
  for (const l of lines) {
    if (cache[l.key]) onLine(l.key, cache[l.key]);
    else todo.set(l.key, l.text);
  }
  let failures = 0;
  for (const [key, text] of todo) {
    if (signal.aborted) return;
    try {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 450))}&langpair=${encodeURIComponent(`${source}|${target}`)}`;
      const res = await fetch(url, { signal });
      const data = await res.json().catch(() => ({}));
      const out = data.responseData?.translatedText || '';
      if (res.status === 429 || /MYMEMORY WARNING/i.test(out)) return onLimit('Daily translation limit reached. The rest will appear tomorrow.');
      if (!res.ok || Number(data.responseStatus) !== 200 || !out) throw new Error('Translation failed');
      cache[key] = decode(out);
      try { localStorage.setItem(cacheKey, JSON.stringify(cache)); } catch { /* storage full: keep going uncached */ }
      onLine(key, cache[key]);
      failures = 0;
    } catch {
      if (signal.aborted) return;
      if (++failures >= 3) return onLimit('Translations are unavailable right now. You can still study and quiz.');
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}
