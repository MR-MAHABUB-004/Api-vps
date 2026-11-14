const YouTubeDownloader = require('./scraper');

const scraper = new YouTubeDownloader();

const STATUS = {
    FORMAT_INVALID: 400,
    INVALID_URL: 400,
    UPSTREAM_FAILED: 502,
    TIMEOUT: 504,
    EXCEPTION: 500
};

function cors(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return true;
    }
    return false;
}

function getParams(req) {
    const src = req.method === 'POST' ? req.body || {} : req.query || {};
    return {
        url: src.url ? String(src.url) : '',
        format: String(src.format || 'mp3').toLowerCase()
    };
}

async function run(req, res) {
    const { url, format } = getParams(req);
    if (!url) {
        res.status(400).json({ success: false, error: 'MISSING_URL', message: 'Parameter "url" wajib diisi.' });
        return null;
    }
    const result = await scraper.scrape(url, format);
    if (!result.success) {
        res.status(STATUS[result.error] || 500).json(result);
        return null;
    }
    return result;
}

module.exports = { scraper, cors, run };
