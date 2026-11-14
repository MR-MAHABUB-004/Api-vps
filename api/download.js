const { cors, run } = require('../lib/common');

// GET  /api/download?url=...&format=mp3
// POST /api/download  { "url": "...", "format": "720" }
module.exports = async (req, res) => {
    if (cors(req, res)) return;
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ success: false, error: 'METHOD_NOT_ALLOWED' });

    const result = await run(req, res);
    if (result) res.status(200).json(result);
};
