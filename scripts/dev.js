// Local stand-in for Vercel: serves public/, runs api/*.js, and applies vercel.json headers.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { Readable } from 'node:stream';

const root = new URL('../', import.meta.url);
const { headers } = JSON.parse(await readFile(new URL('vercel.json', root), 'utf8'));
const common = Object.fromEntries(headers[0].headers.map((h) => [h.key, h.value]));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

export const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const api = /^\/api\/([a-z]+)$/.exec(url.pathname);
    let response;
    if (api) {
      const mod = await import(new URL(`api/${api[1]}.js`, root)).catch((e) => { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; });
      const fn = mod?.[req.method];
      const hasBody = !['GET', 'HEAD'].includes(req.method);
      response = fn
        ? await fn(new Request(url, { method: req.method, headers: req.headers, ...(hasBody && { body: Readable.toWeb(req), duplex: 'half' }) }))
        : new Response(null, { status: mod ? 405 : 404 });
    } else {
      const path = url.pathname === '/' ? '/index.html' : url.pathname;
      const file = await readFile(new URL(`public${path}`, root)).catch(() => null);
      response = new Response(file ?? 'Not found', { status: file ? 200 : 404, headers: { 'Content-Type': types[extname(path)] || 'text/plain' } });
    }
    res.writeHead(response.status, { ...common, ...Object.fromEntries(response.headers) });
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    console.error(e);
    res.writeHead(500).end();
  }
});

if (process.argv[1] === import.meta.filename) {
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, () => console.log(`http://localhost:${port}`));
}
