const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');

let mainWindow;

// Determine app root (works both in dev and packaged)
const appRoot = app.isPackaged
  ? path.join(process.resourcesPath, 'app')
  : path.join(__dirname, '..');

// ─── Static file server (needed for ES modules + CORS) ───────────────────────
const MIME = {
  '.html': 'text/html',
  '.js':   'application/javascript',
  '.css':  'text/css',
  '.vrm':  'application/octet-stream',
  '.glb':  'application/octet-stream',
  '.png':  'image/png',
  '.ico':  'image/x-icon',
};

const server = http.createServer((req, res) => {
  // Strip query string
  const urlPath = req.url.split('?')[0];
  let filePath = path.join(appRoot, decodeURIComponent(urlPath));

  // Default to index.html
  if (filePath.endsWith('/') || urlPath === '/') {
    filePath = path.join(appRoot, 'index.html');
  }

  // Prevent path traversal
  if (!filePath.startsWith(appRoot)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404); res.end('Not found'); return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Opener-Policy': 'same-origin',
    });
    res.end(data);
  });
});

let port = 7700;
server.listen(port, '127.0.0.1', () => {
  console.log(`Local server on http://127.0.0.1:${port}`);
});

server.on('error', () => {
  port = 7701;
  server.listen(port, '127.0.0.1');
});

// ─── Electron Window ──────────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 760,
    minWidth: 800,
    minHeight: 500,
    title: 'VRM Motion Capture',
    backgroundColor: '#0d0d1a',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,         // Allow loading local VRM files via blob URLs
      allowRunningInsecureContent: false,
    },
    // No icon file required; remove if you add one
    // icon: path.join(__dirname, 'icon.ico'),
  });

  mainWindow.loadURL(`http://127.0.0.1:${port}/index.html`);
  mainWindow.setMenu(null);

  // Open DevTools in dev mode
  if (!app.isPackaged) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  // Handle external links
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.on('ready', () => {
  // Request camera permission on macOS
  if (process.platform === 'darwin') {
    const { systemPreferences } = require('electron');
    systemPreferences.askForMediaAccess('camera').catch(console.error);
  }
  createWindow();
});

app.on('window-all-closed', () => {
  server.close();
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});
