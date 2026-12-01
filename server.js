/**
 * server.js  –  servidor de desarrollo (alternativa a Electron)
 * Ejecutar con:  node server.js
 * Luego abrir:   http://localhost:7700
 */
const http = require('http');
const fs   = require('fs');
const path = require('path');

const PORT = 7700;
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.mjs':  'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.vrm':  'application/octet-stream',
  '.glb':  'application/octet-stream',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.ico':  'image/x-icon',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.bin':  'application/octet-stream',
};

const server = http.createServer((req, res) => {
  let urlPath = req.url.split('?')[0];
  if (urlPath === '/') urlPath = '/index.html';

  const filePath = path.join(ROOT, decodeURIComponent(urlPath));

  // Safety check
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      console.warn(`404: ${urlPath}`);
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end(`Not found: ${urlPath}`);
      return;
    }
    const ext  = path.extname(filePath).toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': mime,
      // Required for SharedArrayBuffer / WASM threads (MediaPipe uses them)
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🎭 VRM MoCap server running at http://127.0.0.1:${PORT}\n`);
  console.log('  Presiona Ctrl+C para detener.\n');

  // Auto-open browser on Windows
  const { exec } = require('child_process');
  exec(`start http://127.0.0.1:${PORT}`);
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n❌ Puerto ${PORT} ocupado. Cierra la otra instancia o cambia PORT en server.js\n`);
  } else {
    console.error(e);
  }
  process.exit(1);
});
