// node tools/serve.mjs [port]
// Serves web/ on this computer only. The port is 4190, or $PORT.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { ROOT, main } from './toolchain.mjs';

const WEB = join(ROOT, 'web');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
  '.wgsl': 'text/plain; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.mp3': 'audio/mpeg', '.bin': 'application/octet-stream', '.css': 'text/css; charset=utf-8', '.ttf': 'font/ttf',
};

/** Resolves with the address and the server. Port 0 takes any free one. `spoil(path, response, body)` may answer instead, for tests of bad downloads: true if it did. `web` is another folder than web/. */
export function serve(port = 0, { spoil, web = WEB } = {}) {
  const server = createServer(async (request, response) => {
    try {
      const { pathname } = new URL(request.url, 'http://localhost');
      const path = normalize(join(web, decodeURIComponent(pathname.endsWith('/') ? `${pathname}index.html` : pathname)));
      if (!path.startsWith(web + sep)) throw new Error('outside');
      const body = await readFile(path);
      if (spoil?.(pathname, response, body)) return;
      response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store', 'content-length': body.length });
      response.end(body);
    } catch {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('Not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ server, address: `http://localhost:${server.address().port}/` }));
  });
}

if (process.argv[1] === import.meta.filename) {
  main(async () => {
    const { address } = await serve(Number(process.argv[2] ?? process.env.PORT ?? 4190));
    console.log(address);
  });
}
