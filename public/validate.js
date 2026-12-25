// Shape checks shared by the sync API and by "Restore" in the browser.

const str = (v, max) => typeof v === 'string' && v.length <= max && !v.includes('\0');
const time = (v) => Number.isSafeInteger(v) && v >= 0;
const KEY = /^(genius|lrclib):\d{1,12}$|^custom:[\w-]{1,64}$/;
const LANG = /^[a-z]{2}(-[A-Z]{2})?$|^auto$/;

export const validSong = (s) => Boolean(s) && str(s.key, 80) && KEY.test(s.key) && str(s.title, 300) && str(s.artist, 300)
  && (s.lyrics === null || (s.key.startsWith('custom:') && str(s.lyrics, 20000)))
  && LANG.test(s.source) && LANG.test(s.target) && s.target !== 'auto' && typeof s.deleted === 'boolean' && time(s.updatedAt);

export const validReview = (r) => Boolean(r) && str(r.songKey, 80) && KEY.test(r.songKey)
  && str(r.lineKey, 14) && /^[0-9a-f]{14}$/.test(r.lineKey)
  && Number.isInteger(r.level) && r.level >= 0 && r.level <= 100 && time(r.nextReview) && time(r.updatedAt);
