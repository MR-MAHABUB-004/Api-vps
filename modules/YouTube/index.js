const path = require('path');
const YouTubeDownloader = require('./scraper');
const FileCache = require('../../lib/cache');
const config = require('../../lib/config');
const { getParams } = require('../../lib/util');

const scraper = new YouTubeDownloader();

// One cache per process. Survives module reloads from the admin panel.
const cache = global.__ytCache || (global.__ytCache = new FileCache({
    dir: path.join(__dirname, '..', '..', 'cache'),
    ttlMs: config.CACHE_TTL_SEC * 1000,
    maxBytes: config.CACHE_MAX_MB * 1024 * 1024
}));

const STATUS = {
    FORMAT_INVALID: 400,
    INVALID_URL: 400,
    UPSTREAM_FAILED: 502,
    TIMEOUT: 504,
    EXCEPTION: 500
};

const MIME = {
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
    opus: 'audio/ogg', ogg: 'audio/ogg', wav: 'audio/wav', webm: 'audio/webm', mp4: 'video/mp4'
};

function extFor(format) {
    return scraper.audioFormats.includes(format) ? format : 'mp4';
}

function baseUrl(req) {
    return `${req.protocol}://${req.get('host')}`;
}

// Shared by "/" and "/redirect". Sends the error itself and returns null on failure.
async function convert(req, res) {
    const p = getParams(req);
    const url = p.url ? String(p.url) : '';
    const format = String(p.format || 'mp3').toLowerCase();

    if (!url) {
        res.status(400).json({ success: false, error: 'MISSING_URL', message: 'Parameter "url" is required.' });
        return null;
    }

    const started = Date.now();
    const bad = scraper.validate(url, format);
    if (bad) { res.status(STATUS[bad.error] || 400).json(bad); return null; }

    try {
        const entry = await cache.getOrCreate(`${format}|${url}`, async () => {
            const result = await scraper.scrape(url, format);
            if (!result.success) throw Object.assign(new Error(result.message), { result });
            return {
                url: result.downloadUrl,
                headers: { 'User-Agent': scraper.headers['User-Agent'] },
                ext: extFor(format),
                meta: { title: result.title, thumbnail: result.thumbnail, format: result.format, type: result.type }
            };
        });

        const m = entry.meta;
        return {
            success: true,
            title: m.title,
            thumbnail: m.thumbnail,
            format: m.format,
            type: m.type,
            streamUrl: `${baseUrl(req)}/YouTube/stream?id=${entry.id}`,
            size: entry.size,
            expiresIn: Math.max(0, Math.round((entry.expiresAt - Date.now()) / 1000)),
            expiresAt: new Date(entry.expiresAt).toISOString(),
            duration: `${((Date.now() - started) / 1000).toFixed(2)}s`
        };
    } catch (err) {
        if (err.result) { res.status(STATUS[err.result.error] || 500).json(err.result); return null; }
        const status = err.status || 502;
        res.status(status).json({ success: false, error: 'DOWNLOAD_FAILED', message: err.message });
        return null;
    }
}

const params = [
    { name: 'url', required: true, description: 'YouTube video link', example: 'https://youtu.be/dQw4w9WgXcQ' },
    { name: 'format', default: 'mp3', options: scraper.supportedFormats, description: 'Audio or video format' }
];

module.exports = {
    description: 'Convert a YouTube link into a temporary stream link hosted on this server (valid for 5 minutes).',
    endpoints: [
        {
            method: ['GET', 'POST'],
            path: '/',
            description: 'Downloads the file into the server cache and returns title, thumbnail and a streamUrl valid for 5 minutes. Can take up to a minute.',
            params,
            handler: async (req, res) => {
                const result = await convert(req, res);
                if (result) res.json(result);
            }
        },
        {
            method: 'GET',
            path: '/redirect',
            redirect: true,
            description: 'Same as above, but redirects straight to the cached stream.',
            params,
            handler: async (req, res) => {
                const result = await convert(req, res);
                if (result) res.redirect(302, result.streamUrl);
            }
        },
        {
            method: 'GET',
            path: '/stream',
            description: 'Streams a cached file (supports Range requests). Returns 410 once expired.',
            params: [{ name: 'id', required: true, description: 'id from the streamUrl' }],
            handler: (req, res) => {
                const id = String(req.query.id || '');
                const entry = /^[a-f0-9]{32}$/.test(id) ? cache.get(id) : null;
                if (!entry) {
                    return res.status(410).json({ success: false, error: 'EXPIRED_OR_NOT_FOUND', message: 'This stream link has expired or does not exist.' });
                }
                const left = Math.max(0, Math.round((entry.expiresAt - Date.now()) / 1000));
                res.setHeader('Content-Type', MIME[entry.ext] || 'application/octet-stream');
                res.setHeader('Cache-Control', `private, max-age=${left}`);
                res.setHeader('X-Expires-In', String(left));
                if (req.query.download === '1') {
                    const name = String(entry.meta.title || 'download').replace(/[^\w\- ]+/g, '').trim().slice(0, 80) || 'download';
                    res.setHeader('Content-Disposition', `attachment; filename="${name}.${entry.ext}"`);
                }
                // sendFile handles Range / If-Range / HEAD for seeking in players.
                res.sendFile(entry.file, { headers: {}, cacheControl: false }, err => {
                    if (err && !res.headersSent) res.status(err.status || 404).json({ success: false, error: 'EXPIRED_OR_NOT_FOUND', message: 'File is gone.' });
                });
            }
        },
        {
            method: 'GET',
            path: '/formats',
            description: 'Lists the supported audio and video formats.',
            params: [],
            handler: (_req, res) => res.json({ audio: scraper.audioFormats, video: scraper.videoFormats })
        }
    ]
};
