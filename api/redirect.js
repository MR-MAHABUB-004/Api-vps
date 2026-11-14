const { cors, run } = require('../lib/common');

// GET /api/download/redirect?url=...&format=...  (rewritten in vercel.json)
module.exports = async (req, res) => {
    if (cors(req, res)) return;
    const result = await run(req, res);
    if (result) res.redirect(302, result.downloadUrl);
};
