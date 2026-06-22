/**
 * RavenDB CORS Proxy
 * ------------------
 * - Serves search-demo.html at http://localhost:5500
 * - Forwards all API calls to RavenDB at 127.0.0.1:8010
 * - Injects CORS headers so the browser never blocks the fetch
 */

const http = require('http');
const fs   = require('fs');
const path = require('path');

const RAVENDB_HOST = '127.0.0.1';
const RAVENDB_PORT = 8724;
const PROXY_PORT   = 5500;
const HTML_FILE    = path.join(__dirname, 'search-demo.html');

const CORS = {
    'Access-Control-Allow-Origin':  '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

http.createServer((req, res) => {

    // ── CORS preflight ──────────────────────────────────────────
    if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS);
        res.end();
        return;
    }

    // ── Serve the HTML demo ─────────────────────────────────────
    if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
        try {
            const html = fs.readFileSync(HTML_FILE, 'utf8');
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...CORS });
            res.end(html);
        } catch (e) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('HTML file not found: ' + HTML_FILE);
        }
        return;
    }

    // ── Proxy everything else → RavenDB ─────────────────────────
    // Strip Origin + Referer so RavenDB's CSRF guard treats this
    // as a trusted server-to-server call, not a browser cross-origin request.
    const { origin, referer, ...forwardHeaders } = req.headers;

    const options = {
        hostname: RAVENDB_HOST,
        port:     RAVENDB_PORT,
        path:     req.url,
        method:   req.method,
        headers:  { ...forwardHeaders, host: `${RAVENDB_HOST}:${RAVENDB_PORT}` }
    };

    const proxy = http.request(options, (ravenRes) => {
        res.writeHead(ravenRes.statusCode, { ...ravenRes.headers, ...CORS });
        ravenRes.pipe(res);
        ravenRes.on('error', () => { try { res.end(); } catch (_) {} });
    });

    proxy.on('error', (err) => {
        res.writeHead(502, { 'Content-Type': 'text/plain', ...CORS });
        res.end(
            `Could not reach RavenDB at ${RAVENDB_HOST}:${RAVENDB_PORT}\n\n` +
            err.message
        );
    });

    req.pipe(proxy);

}).listen(PROXY_PORT, () => {
    console.log('');
    console.log('  ✅  RavenDB Furniture Search Demo');
    console.log('  ─────────────────────────────────────────');
    console.log(`  Demo  →  http://localhost:${PROXY_PORT}`);
    console.log(`  Proxy →  forwarding to RavenDB at ${RAVENDB_HOST}:${RAVENDB_PORT}`);
    console.log('');
    console.log('  Keep this window open while presenting.');
    console.log('  Press Ctrl+C to stop.');
    console.log('');
});
