const YouTubeDownloader = require('./scraper');
const { getParams } = require('../../lib/util');

const scraper = new YouTubeDownloader();

const STATUS = {
    FORMAT_INVALID: 400,
    INVALID_URL: 400,
    UPSTREAM_FAILED: 502,
    TIMEOUT: 504,
    EXCEPTION: 500
};

// Shared by "/" and "/redirect". Sends the error itself and returns null on failure.
async function convert(req, res) {
    const p = getParams(req);
    const url = p.url ? String(p.url) : '';
    const format = String(p.format || 'mp3').toLowerCase();

    if (!url) {
        res.status(400).json({ success: false, error: 'MISSING_URL', message: 'Parameter "url" is required.' });
        return null;
    }
    const result = await scraper.scrape(url, format);
    if (!result.success) {
        res.status(STATUS[result.error] || 500).json(result);
        return null;
    }
    return result;
}

const params = [
    { name: 'url', required: true, description: 'YouTube video link', example: 'https://youtu.be/dQw4w9WgXcQ' },
    { name: 'format', default: 'mp3', options: scraper.supportedFormats, description: 'Audio or video format' }
];

module.exports = {
    description: 'Convert a YouTube link into a direct audio or video download link.',
    endpoints: [
        {
            method: ['GET', 'POST'],
            path: '/',
            description: 'Returns title, thumbnail and downloadUrl as JSON. Can take up to a minute.',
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
            description: 'Same as above, but redirects straight to the file.',
            params,
            handler: async (req, res) => {
                const result = await convert(req, res);
                if (result) res.redirect(302, result.downloadUrl);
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
