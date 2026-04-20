const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');
const https = require('https');
const http = require('http');
const { URL } = require('url');

const isDev = !app.isPackaged;

// Disable CORS so IPTV streams load without issues
app.commandLine.appendSwitch('disable-web-security');
app.commandLine.appendSwitch('disable-features', 'OutOfBlinkCors');
app.commandLine.appendSwitch('ignore-certificate-errors');

// Enable hardware video decoding + HEVC/H.265 support (needed for many IPTV providers)
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport,HardwareVideoDecoder,VideoDecodeAcceleration,AudioTrackConfiguration');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

// ─── Data storage ────────────────────────────────────────────────────────────

function getDataPath() {
    return path.join(app.getPath('userData'), 'iptv-data.json');
}

function readData() {
    try {
        const raw = fs.readFileSync(getDataPath(), 'utf8');
        return JSON.parse(raw);
    } catch {
        return { playlists: [], channels: {} };
    }
}

function writeData(data) {
    fs.writeFileSync(getDataPath(), JSON.stringify(data, null, 2), 'utf8');
}

// ─── M3U parser ──────────────────────────────────────────────────────────────

function parseM3u(text) {
    const lines = text.split('\n');
    const channels = [];
    let pendingInfo = null;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;

        if (line.startsWith('#EXTINF:')) {
            const name = line.match(/,(.+)$/)?.[1]?.trim() || 'Sin nombre';
            const group = line.match(/group-title="([^"]+)"/i)?.[1]?.trim() || 'General';
            const logo = line.match(/tvg-logo="([^"]+)"/i)?.[1]?.trim() || '';
            const tvgName = line.match(/tvg-name="([^"]+)"/i)?.[1]?.trim() || name;
            pendingInfo = { name: tvgName || name, group, logo };
        } else if (pendingInfo && !line.startsWith('#') && (line.startsWith('http') || line.startsWith('rtmp'))) {
            channels.push({
                id: `ch_${channels.length}`,
                name: pendingInfo.name,
                group: pendingInfo.group,
                logo: pendingInfo.logo,
                url: line,
            });
            pendingInfo = null;
        }
    }
    return channels;
}

// ─── HTTP fetch helper (bypasses renderer CORS) ───────────────────────────────

function fetchUrl(urlStr, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
        const parsed = new URL(urlStr);
        const mod = parsed.protocol === 'https:' ? https : http;
        const options = {
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: parsed.pathname + parsed.search,
            method: 'GET',
            headers: {
                'User-Agent': 'IPTV-Player/1.0',
                'Accept': '*/*',
            },
            rejectUnauthorized: false,
            timeout: timeoutMs,
        };

        const req = mod.request(options, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                fetchUrl(res.headers.location, timeoutMs).then(resolve).catch(reject);
                return;
            }
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
            res.on('error', reject);
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
        req.end();
    });
}

// ─── IPC handlers ────────────────────────────────────────────────────────────

ipcMain.handle('get-playlists', () => {
    const data = readData();
    return data.playlists;
});

ipcMain.handle('get-channels', (_event, playlistId) => {
    const data = readData();
    return data.channels[playlistId] || [];
});

ipcMain.handle('import-m3u', async (_event, url) => {
    if (!url || !url.startsWith('http')) {
        return { ok: false, error: 'URL inválida. Debe empezar con http://' };
    }
    try {
        const text = await fetchUrl(url, 60000);
        if (!text.includes('#EXTM3U') && !text.includes('#EXTINF')) {
            return { ok: false, error: 'El archivo no parece una playlist M3U válida.' };
        }
        const channels = parseM3u(text);
        if (channels.length === 0) {
            return { ok: false, error: 'No se encontraron canales en la playlist.' };
        }

        const data = readData();
        const id = `pl_${Date.now()}`;
        const name = new URL(url).hostname || 'Mi Playlist';

        data.playlists.push({
            id,
            name,
            url,
            importedAt: new Date().toISOString(),
            channelCount: channels.length,
        });
        data.channels[id] = channels;
        writeData(data);

        return { ok: true, playlistId: id, channelCount: channels.length };
    } catch (err) {
        return { ok: false, error: `Error al importar: ${err.message}` };
    }
});

ipcMain.handle('refresh-playlist', async (_event, playlistId) => {
    const data = readData();
    const pl = data.playlists.find((p) => p.id === playlistId);
    if (!pl) return { ok: false, error: 'Playlist no encontrada.' };
    try {
        const text = await fetchUrl(pl.url, 60000);
        const channels = parseM3u(text);
        data.channels[playlistId] = channels;
        pl.importedAt = new Date().toISOString();
        pl.channelCount = channels.length;
        writeData(data);
        return { ok: true, channelCount: channels.length };
    } catch (err) {
        return { ok: false, error: err.message };
    }
});

ipcMain.handle('delete-playlist', (_event, playlistId) => {
    const data = readData();
    data.playlists = data.playlists.filter((p) => p.id !== playlistId);
    delete data.channels[playlistId];
    writeData(data);
    return { ok: true };
});

// ─── VLC live stream transcoding ────────────────────────────────────────────

function findVlc() {
    const candidates = [
        'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe',
        'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe',
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'VideoLAN', 'VLC', 'vlc.exe'),
        path.join(process.env.ProgramFiles || '', 'VideoLAN', 'VLC', 'vlc.exe'),
    ];
    for (const p of candidates) {
        try { if (fs.existsSync(p)) return p; } catch { }
    }
    return null;
}

function getFreePort(min = 20000, max = 29999) {
    return new Promise((resolve, reject) => {
        const port = min + Math.floor(Math.random() * (max - min));
        const server = net.createServer();
        server.listen(port, '127.0.0.1', () => {
            server.close(() => resolve(port));
        });
        server.on('error', () =>
            getFreePort(min, max).then(resolve).catch(reject)
        );
    });
}

const vlcStreams = new Map(); // port → { url, proc }

// Check if VLC HTTP output is actually producing data (not just accepting connections)
function probeVlcStream(port, maxRetries = 20) {
    return new Promise((resolve) => {
        let attempts = 0;
        const check = () => {
            attempts++;
            let bytesReceived = 0;
            const req = http.get(`http://127.0.0.1:${port}/`, (res) => {
                res.on('data', (chunk) => {
                    bytesReceived += chunk.length;
                    if (bytesReceived >= 8192) { // Wait for 8KB of actual TS data
                        res.destroy();
                        resolve(true);
                    }
                });
                res.on('end', () => {
                    if (bytesReceived > 0) resolve(true);
                    else if (attempts < maxRetries) setTimeout(check, 600);
                    else resolve(false);
                });
                res.on('error', () => {
                    if (attempts < maxRetries) setTimeout(check, 600);
                    else resolve(false);
                });
            });
            req.on('error', () => {
                if (attempts < maxRetries) setTimeout(check, 600);
                else resolve(false);
            });
            req.setTimeout(3000, () => { req.destroy(); if (attempts < maxRetries) setTimeout(check, 600); else resolve(false); });
        };
        check();
    });
}

// Probe audio tracks from a stream using VLC
ipcMain.handle('probe-audio-tracks', async (_event, inputUrl) => {
    const vlcExe = findVlc();
    if (!vlcExe) return [];
    const vlcDir = path.dirname(vlcExe);
    console.log('[vlc] probing audio tracks for:', inputUrl);

    return new Promise((resolve) => {
        let output = '';
        const proc = spawn(vlcExe, [
            '-I', 'rc',
            '--rc-quiet',
            '--vout=vdummy',
            '--aout=adummy',
            '--verbose=2',
            '--no-video-title-show',
            '--no-crashdump',
            '--no-qt-privacy-ask',
            '--network-caching=500',
            '--run-time=5',
            '--play-and-exit',
            inputUrl,
            'vlc://quit',
        ], {
            windowsHide: true,
            cwd: vlcDir,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, VLC_PLUGIN_PATH: path.join(vlcDir, 'plugins') },
        });

        proc.stdout?.on('data', (d) => { output += d.toString(); });
        proc.stderr?.on('data', (d) => { output += d.toString(); });

        const timer = setTimeout(() => { try { proc.kill(); } catch { } }, 12000);

        proc.on('close', () => {
            clearTimeout(timer);
            const tracks = [];
            const lines = output.split(/\r?\n/);

            // Parse VLC MKV demux output: track entries as blocks
            // Format: "Track Entry" starts a new track, followed by
            //   "Track Type=audio|video|subtitle"
            //   "Track Language=`spa'"
            //   "Track Name=Latino"
            let currentTrack = null;
            for (const line of lines) {
                if (line.includes('Track Entry')) {
                    if (currentTrack && currentTrack.type === 'audio') {
                        tracks.push(currentTrack);
                    }
                    currentTrack = { type: '', lang: '', name: '' };
                    continue;
                }
                if (!currentTrack) continue;
                const typeMatch = line.match(/Track Type=(\w+)/);
                if (typeMatch) currentTrack.type = typeMatch[1].toLowerCase();
                const langMatch = line.match(/Track Language=`(\w+)'/);
                if (langMatch) currentTrack.lang = langMatch[1].toLowerCase();
                const nameMatch = line.match(/Track Name=(.+?)$/);
                if (nameMatch) currentTrack.name = nameMatch[1].trim();
            }
            // Don't forget the last track
            if (currentTrack && currentTrack.type === 'audio') {
                tracks.push(currentTrack);
            }

            // Fallback: TS demux or avformat audio track detection
            if (tracks.length === 0) {
                let audioCount = 0;
                for (const line of lines) {
                    // TS: "* pid=NNN type=... Audio"
                    // avformat: "Stream #0:N ... Audio: ..."
                    if (/\baudio\b/i.test(line) && (/pid=\d+/i.test(line) || /Stream #/i.test(line))) {
                        const langMatch = line.match(/\(([a-z]{2,3})\)/i);
                        tracks.push({ type: 'audio', lang: langMatch ? langMatch[1].toLowerCase() : '', name: '' });
                        audioCount++;
                    }
                }
            }

            // Build result with labels
            const result = tracks.map((t, i) => ({
                id: i,
                lang: t.lang === 'und' ? '' : t.lang,
                label: t.name || langToName(t.lang) || `Pista ${i + 1}`,
            }));

            console.log('[vlc] detected audio tracks:', result);
            resolve(result);
        });
    });
});

function langToName(code) {
    const map = { spa: 'Español', eng: 'English', fre: 'Français', por: 'Português', ger: 'Deutsch', ita: 'Italiano', jpn: '日本語', kor: '한국어', chi: '中文', ara: 'العربية', rus: 'Русский', hin: 'हिन्दी', und: 'Desconocido', mul: 'Múltiple', lat: 'Latino' };
    return map[code] || (code ? code.toUpperCase() : '');
}

ipcMain.handle('vlc-stream-start', async (_event, inputUrl, audioTrack, startTime, lang) => {
    const vlcExe = findVlc();
    if (!vlcExe) return { ok: false, error: 'VLC no está instalado. Descárgalo en videolan.org para reproducir canales en vivo.' };

    const trackNum = typeof audioTrack === 'number' ? audioTrack : -1;
    const startSec = typeof startTime === 'number' && startTime > 0 ? Math.floor(startTime) : 0;
    const cacheKey = `${inputUrl}::${trackNum}::${startSec}`;
    console.log('[vlc] start request for:', inputUrl, 'audio track:', trackNum, 'start:', startSec);

    // Reuse existing stream for same URL + audio track + position
    for (const [port, entry] of vlcStreams.entries()) {
        if (entry.cacheKey === cacheKey) {
            console.log('[vlc] reusing existing stream on port', port);
            return { ok: true, url: `http://127.0.0.1:${port}/`, port };
        }
    }

    // Kill previous VLC streams to free resources
    for (const [port, { proc }] of vlcStreams.entries()) {
        try { proc.kill(); } catch { }
        vlcStreams.delete(port);
    }

    const port = await getFreePort();
    console.log('[vlc] spawning on port', port, 'exe:', vlcExe);

    const vlcDir = path.dirname(vlcExe);
    const sout = `#transcode{vcodec=h264,vb=1500,acodec=aac,ab=128,channels=2,samplerate=44100}:http{mux=ts,dst=127.0.0.1:${port}/}`;

    const args = [
        '-I', 'rc',
        '--rc-quiet',
        '--vout=vdummy',
        '--aout=adummy',
        '--no-video-title-show',
        '--no-crashdump',
        '--no-qt-privacy-ask',
        '--live-caching=1500',
        '--network-caching=3000',
        inputUrl,
        '--sout', sout,
        '--sout-keep',
    ];
    // Audio track selection
    // Use --audio-language for Spanish/Latino tracks — more reliable than track index
    // (MKV containers can reorder tracks internally, making --audio-track=N pick the wrong one)
    const SPANISH_LANGS = ['spa', 'es', 'lat', 'latino', 'latam'];
    const langLower = (lang || '').toLowerCase();
    if (SPANISH_LANGS.includes(langLower)) {
        args.push('--audio-language=spa,lat,es');
        console.log('[vlc] using --audio-language=spa,lat,es for track lang:', lang);
    } else if (trackNum >= 0) {
        args.push(`--audio-track=${trackNum}`);
    }
    // Start time for seeking
    if (startSec > 0) args.push(`--start-time=${startSec}`);

    const proc = spawn(vlcExe, args, {
        windowsHide: true,
        detached: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        cwd: vlcDir,
        env: { ...process.env, VLC_PLUGIN_PATH: path.join(vlcDir, 'plugins') },
    });

    proc.stdout?.on('data', (d) => console.log('[vlc:out]', d.toString().trim()));
    proc.stderr?.on('data', (d) => console.log('[vlc:err]', d.toString().trim()));
    proc.on('error', (e) => console.error('[vlc] spawn error:', e.message));
    proc.on('exit', (code) => console.log('[vlc] exited with code', code));

    vlcStreams.set(port, { cacheKey, proc });

    const ready = await probeVlcStream(port);
    if (!ready) {
        console.error('[vlc] stream not reachable after timeout on port', port);
        try { proc.kill(); } catch { }
        vlcStreams.delete(port);
        return { ok: false, error: 'VLC no pudo iniciar el stream. Verifica que el canal funciona.' };
    }

    console.log('[vlc] stream ready on http://127.0.0.1:' + port);
    return { ok: true, url: `http://127.0.0.1:${port}/`, port };
});

ipcMain.handle('vlc-stream-stop', (_event, port) => {
    const entry = vlcStreams.get(port);
    if (entry) {
        console.log('[vlc] stopping stream on port', port);
        try { entry.proc.kill(); } catch { }
        vlcStreams.delete(port);
    }
    return { ok: true };
});

// ─── Stream proxy server ─────────────────────────────────────────────────────
// Proxies IPTV streams through Node.js so Chromium avoids CORS/User-Agent issues.
// Rewrites HLS manifests so segment URLs also go through the proxy.

let PROXY_PORT = 19876;

function startProxyServer() {
    const server = http.createServer((req, res) => {
        // Handle CORS preflight
        if (req.method === 'OPTIONS') {
            res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' });
            res.end();
            return;
        }

        let targetUrl;
        try {
            const u = new URL(req.url, `http://127.0.0.1:${PROXY_PORT}`);
            targetUrl = u.searchParams.get('url');
            if (!targetUrl) throw new Error('missing url');
        } catch {
            res.writeHead(400);
            res.end('Bad request');
            return;
        }

        let parsed;
        try { parsed = new URL(targetUrl); }
        catch { res.writeHead(400); res.end('Invalid target URL'); return; }

        const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
        const commonHeaders = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
        };

        const fetchUrl = (fetchTarget, redirectCount) => {
            if (redirectCount > 5) { res.writeHead(502); res.end('Too many redirects'); return; }
            let fparsed;
            try { fparsed = new URL(fetchTarget); } catch { res.writeHead(400); res.end(); return; }
            const fmod = fparsed.protocol === 'https:' ? https : http;
            const options = {
                hostname: fparsed.hostname,
                port: fparsed.port || (fparsed.protocol === 'https:' ? 443 : 80),
                path: fparsed.pathname + fparsed.search,
                method: 'GET',
                headers: {
                    'User-Agent': UA,
                    'Accept': '*/*',
                    ...(req.headers['range'] ? { 'Range': req.headers['range'] } : {}),
                },
                rejectUnauthorized: false,
                timeout: 20000,
            };

            const proxyReq = fmod.request(options, (proxyRes) => {
                // Follow redirects
                if ([301, 302, 307, 308].includes(proxyRes.statusCode) && proxyRes.headers.location) {
                    proxyRes.resume(); // drain
                    const loc = proxyRes.headers.location;
                    const nextUrl = loc.startsWith('http') ? loc : new URL(loc, fetchTarget).toString();
                    fetchUrl(nextUrl, redirectCount + 1);
                    return;
                }

                const ct = (proxyRes.headers['content-type'] || '').toLowerCase();
                // Check FINAL URL after redirects, not original targetUrl
                const isHlsManifest = ct.includes('mpegurl') || ct.includes('x-mpegurl') || fetchTarget.includes('.m3u8');

                if (isHlsManifest) {
                    const chunks = [];
                    proxyRes.on('data', (c) => chunks.push(c));
                    proxyRes.on('end', () => {
                        let manifest = Buffer.concat(chunks).toString('utf8');
                        const baseUrl = fetchTarget.substring(0, fetchTarget.lastIndexOf('/') + 1);

                        manifest = manifest.split('\n').map((line) => {
                            const trimmed = line.trim();
                            if (!trimmed || trimmed.startsWith('#')) return line;
                            const absUrl = trimmed.startsWith('http') ? trimmed : baseUrl + trimmed;
                            return `http://127.0.0.1:${PROXY_PORT}/?url=${encodeURIComponent(absUrl)}`;
                        }).join('\n');

                        manifest = manifest.replace(/URI="([^"]+)"/g, (_m, uri) => {
                            const absUri = uri.startsWith('http') ? uri : baseUrl + uri;
                            return `URI="http://127.0.0.1:${PROXY_PORT}/?url=${encodeURIComponent(absUri)}"`;
                        });

                        res.writeHead(200, { ...commonHeaders, 'Content-Type': 'application/vnd.apple.mpegurl' });
                        res.end(manifest);
                    });
                } else {
                    const outHeaders = { ...commonHeaders };
                    if (proxyRes.headers['content-type']) outHeaders['Content-Type'] = proxyRes.headers['content-type'];
                    if (proxyRes.headers['content-length']) outHeaders['Content-Length'] = proxyRes.headers['content-length'];
                    if (proxyRes.headers['content-range']) outHeaders['Content-Range'] = proxyRes.headers['content-range'];
                    res.writeHead(proxyRes.statusCode, outHeaders);
                    proxyRes.pipe(res);
                }
            });

            proxyReq.on('error', () => { try { res.writeHead(502); res.end(); } catch { } });
            proxyReq.end();
        };

        fetchUrl(targetUrl, 0);
    });

    server.on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
            PROXY_PORT += 1;
            server.listen(PROXY_PORT, '127.0.0.1');
        } else {
            console.error('[proxy] server error:', err.message);
        }
    });

    server.listen(PROXY_PORT, '127.0.0.1', () => {
        console.log(`[proxy] stream proxy running on http://127.0.0.1:${PROXY_PORT}`);
    });
}

ipcMain.handle('get-proxy-port', () => PROXY_PORT);

// ─── Window ──────────────────────────────────────────────────────────────────

let mainWindow = null;

ipcMain.handle('set-window-movable', (_event, movable) => {
    if (mainWindow) mainWindow.setMovable(movable);
});

function createWindow() {
    const win = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 900,
        minHeight: 600,
        backgroundColor: '#0d0d14',
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
            webSecurity: false,
        },
        titleBarStyle: 'hidden',
        titleBarOverlay: {
            color: 'rgba(0, 0, 0, 0)',
            symbolColor: '#ffffff',
            height: 38,
        },
        autoHideMenuBar: true,
    });

    mainWindow = win;

    if (isDev) {
        win.loadURL('http://localhost:5173');
    } else {
        win.loadFile(path.join(__dirname, 'dist', 'index.html'));
    }
}

app.whenReady().then(() => {
    startProxyServer();
    createWindow();
});

app.on('window-all-closed', () => {
    for (const { proc } of vlcStreams.values()) {
        try { proc.kill(); } catch { }
    }
    if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
