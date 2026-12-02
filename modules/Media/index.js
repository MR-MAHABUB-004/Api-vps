const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream');
const { getParams } = require('../../lib/util');
const config = require('../../lib/config');

const STORAGE = path.join(__dirname, '..', '..', 'storage', 'media');
fs.mkdirSync(STORAGE, { recursive: true });

const MAX_SIZE = 500 * 1024 * 1024; // 500 MB
const ADMIN_KEY = config.ADMIN_PASSWORD; // delete uses the ADMIN_PASSWORD from ecosystem.config.js
const TYPES = { '.mp3': 'audio/mpeg', '.mp4': 'video/mp4' };

const baseUrl = (req) =>
    `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.get('host')}`;

const safeName = (n) => /^[a-f0-9]{16}\.(mp3|mp4)$/.test(n || '');

module.exports = {
    description: 'Host mp3/mp4 files and get a direct streamable URL (supports Range/seek).',
    endpoints: [
        {
            method: ['GET'],
            path: '/upload',
            redirect: true, // dashboard button opens the page in a new tab
            description: 'Opens the HTML page to upload mp3/mp4 files (use this, not the POST below, from the dashboard).',
            params: [],
            handler: (req, res) => {
                res.type('html').sendFile(path.join(__dirname, 'upload.html'));
            }
        },
        {
            method: ['POST'],
            path: '/upload',
            description: 'Raw upload (curl --data-binary / the upload page). The dashboard form cannot send files; open GET /Media/upload instead.',
            params: [
                { name: 'filename', required: true, description: 'Original file name (.mp3 or .mp4)', example: 'song.mp3' }
            ],
            handler: (req, res) => {
                const { filename } = getParams(req);
                // Dashboard "Send request" sends JSON (and curl -d defaults to urlencoded); express already
                // consumed that body, so there is no file left to read.
                if (req._body) {
                    return res.status(400).json({
                        success: false,
                        error: 'SEND_RAW_FILE_BODY',
                        message: 'Send the file as the raw body with Content-Type: application/octet-stream, or open /Media/upload to upload from the browser.'
                    });
                }
                if (!filename) return res.status(400).json({ success: false, error: 'MISSING_FILENAME' });

                const ext = path.extname(String(filename)).toLowerCase();
                if (!TYPES[ext]) return res.status(400).json({ success: false, error: 'ONLY_MP3_MP4_ALLOWED' });

                const declared = parseInt(req.headers['content-length'] || '0', 10);
                if (declared > MAX_SIZE) return res.status(413).json({ success: false, error: 'FILE_TOO_LARGE' });

                const id = crypto.randomBytes(8).toString('hex');
                const name = id + ext;
                const dest = path.join(STORAGE, name);
                const out = fs.createWriteStream(dest);

                let size = 0;
                let aborted = false;
                req.on('data', (c) => {
                    size += c.length;
                    if (size > MAX_SIZE && !aborted) {
                        aborted = true;
                        req.unpipe(out);
                        out.destroy();
                        fs.unlink(dest, () => {});
                        res.status(413).json({ success: false, error: 'FILE_TOO_LARGE' });
                    }
                });

                pipeline(req, out, (err) => {
                    if (aborted) return;
                    if (err || size === 0) {
                        fs.unlink(dest, () => {});
                        return res.status(500).json({ success: false, error: err ? 'UPLOAD_FAILED' : 'EMPTY_FILE' });
                    }
                    res.json({
                        success: true,
                        id,
                        name,
                        size,
                        type: TYPES[ext],
                        url: `${baseUrl(req)}${req.baseUrl}/file/${name}`
                    });
                });
            }
        },
        {
            method: ['GET', 'HEAD'],
            path: '/file/:name',
            description: 'Direct stream URL (e.g. /Media/file/<id>.mp3). Supports Range requests.',
            params: [
                { name: 'name', required: true, description: 'File name returned by upload', example: 'a1b2c3d4e5f60718.mp3' }
            ],
            handler: (req, res) => {
                const name = req.params.name;
                if (!safeName(name)) return res.status(404).json({ success: false, error: 'NOT_FOUND' });

                const file = path.join(STORAGE, name);
                fs.stat(file, (err, stat) => {
                    if (err) return res.status(404).json({ success: false, error: 'NOT_FOUND' });

                    const total = stat.size;
                    const type = TYPES[path.extname(name)];
                    const headers = {
                        'Content-Type': type,
                        'Accept-Ranges': 'bytes',
                        'Cache-Control': 'public, max-age=31536000, immutable',
                        'Access-Control-Allow-Origin': '*'
                    };

                    const range = req.headers.range;
                    let start = 0;
                    let end = total - 1;
                    let status = 200;

                    if (range) {
                        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
                        if (!m) return res.status(416).set('Content-Range', `bytes */${total}`).end();
                        if (m[1] === '' && m[2] !== '') {
                            start = Math.max(total - parseInt(m[2], 10), 0);
                        } else {
                            start = parseInt(m[1], 10);
                            if (m[2] !== '') end = Math.min(parseInt(m[2], 10), total - 1);
                        }
                        if (isNaN(start) || start > end || start >= total) {
                            return res.status(416).set('Content-Range', `bytes */${total}`).end();
                        }
                        status = 206;
                        headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
                    }

                    headers['Content-Length'] = end - start + 1;
                    res.writeHead(status, headers);
                    if (req.method === 'HEAD') return res.end();

                    const stream = fs.createReadStream(file, { start, end });
                    stream.on('error', () => res.destroy());
                    res.on('close', () => stream.destroy());
                    stream.pipe(res);
                });
            }
        },
        {
            method: ['GET'],
            path: '/list',
            description: 'List hosted files.',
            params: [],
            handler: (req, res) => {
                const base = baseUrl(req);
                const files = fs.readdirSync(STORAGE)
                    .filter(safeName)
                    .map((name) => {
                        const st = fs.statSync(path.join(STORAGE, name));
                        return { name, size: st.size, created: st.birthtime, url: `${base}${req.baseUrl}/file/${name}` };
                    })
                    .sort((a, b) => b.created - a.created);
                res.json({ success: true, count: files.length, files });
            }
        },
        {
            method: ['GET', 'DELETE'],
            path: '/delete',
            description: 'Delete a hosted file. key = ADMIN_PASSWORD from ecosystem.config.js.',
            params: [
                { name: 'name', required: true, description: 'File name', example: 'a1b2c3d4e5f60718.mp3' },
                { name: 'key', required: true, description: 'Admin password', example: 'your-admin-password' }
            ],
            handler: (req, res) => {
                const { name, key } = getParams(req);
                if (!ADMIN_KEY || key !== ADMIN_KEY) return res.status(403).json({ success: false, error: 'FORBIDDEN' });
                if (!safeName(name)) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
                fs.unlink(path.join(STORAGE, name), (err) =>
                    err ? res.status(404).json({ success: false, error: 'NOT_FOUND' }) : res.json({ success: true })
                );
            }
        }
    ]
};
