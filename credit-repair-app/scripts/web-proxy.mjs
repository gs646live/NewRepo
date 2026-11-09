// One-origin web server for trying the app in a browser:
//   /supabase/*  → the local Supabase stack (http://127.0.0.1:54321)
//   everything else → the Expo web dev server (default :8081, with websockets for live reload),
//                     or a static export when started with --static <dir>.
// The app is built with EXPO_PUBLIC_SUPABASE_URL=/supabase, so the browser only ever talks to this
// one origin — handy behind tunnels and previews.
//
//   node scripts/web-proxy.mjs                    # proxy to `expo start --web --port 8081`
//   node scripts/web-proxy.mjs --static app/dist  # serve a static export
import http from 'node:http';
import net from 'node:net';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const PORT = Number(process.env.PORT ?? 8080);
const SUPABASE = { host: '127.0.0.1', port: Number(process.env.SUPABASE_PORT ?? 54321) };
const APP = { host: '127.0.0.1', port: Number(process.env.APP_PORT ?? 8081) };
const staticIdx = process.argv.indexOf('--static');
const STATIC_DIR = staticIdx > -1 ? resolve(process.argv[staticIdx + 1]) : null;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.map': 'application/json' };

function proxy(req, res, target, path, extraHeaders = {}) {
  const headers = { ...req.headers, ...extraHeaders, host: `${target.host}:${target.port}` };
  const upstream = http.request({ host: target.host, port: target.port, path, method: req.method, headers }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  upstream.on('error', (e) => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
    res.end(`Upstream unavailable (${target.host}:${target.port}): ${e.message}`);
  });
  req.pipe(upstream);
}

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  let file = normalize(join(STATIC_DIR, decodeURIComponent(url.pathname)));
  if (!file.startsWith(STATIC_DIR)) return res.writeHead(403).end();
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(STATIC_DIR, 'index.html'); // single-page app
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
  createReadStream(file).pipe(res);
}

const ADMIN_FILE = resolve(new URL('../admin/index.html', import.meta.url).pathname);

const server = http.createServer((req, res) => {
  if (req.url === '/admin' || req.url.startsWith('/admin/') || req.url.startsWith('/admin?')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    return createReadStream(ADMIN_FILE).pipe(res);
  }
  if (req.url.startsWith('/supabase/')) {
    return proxy(req, res, SUPABASE, req.url.slice('/supabase'.length), {
      'x-forwarded-host': req.headers.host ?? '',
      'x-forwarded-prefix': '/supabase',
    });
  }
  if (STATIC_DIR) return serveStatic(req, res);
  return proxy(req, res, APP, req.url);
});

// Live-reload websockets to Metro.
server.on('upgrade', (req, socket, head) => {
  if (STATIC_DIR) return socket.destroy();
  const target = req.url.startsWith('/supabase/') ? SUPABASE : APP;
  const path = req.url.startsWith('/supabase/') ? req.url.slice('/supabase'.length) : req.url;
  const up = net.connect(target.port, target.host, () => {
    const lines = [`${req.method} ${path} HTTP/1.1`, ...Object.entries({ ...req.headers, host: `${target.host}:${target.port}` }).map(([k, v]) => `${k}: ${v}`)];
    up.write(lines.join('\r\n') + '\r\n\r\n');
    if (head?.length) up.write(head);
    socket.pipe(up).pipe(socket);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});

server.listen(PORT, () => {
  console.log(`Web app on http://localhost:${PORT}  (API → /supabase → ${SUPABASE.host}:${SUPABASE.port}; app → ${STATIC_DIR ?? `${APP.host}:${APP.port}`})`);
});
