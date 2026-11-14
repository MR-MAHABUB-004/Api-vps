const { cors, scraper } = require('../lib/common');

module.exports = (req, res) => {
    if (cors(req, res)) return;
    res.status(200).json({ audio: scraper.audioFormats, video: scraper.videoFormats });
};
