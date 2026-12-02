// Folder name = route  ->  modules/YtSearch  ->  /YtSearch
const yts = require('yt-search');
const { getParams } = require('../../lib/util');

function getVideoId(url) {
    const m = String(url).match(
        /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/))([\w-]{11})/
    );
    return m ? m[1] : null;
}

module.exports = {
    description: 'YouTube search & video info (yt-search).',
    endpoints: [
        {
            method: ['GET', 'POST'],
            path: '/',
            description: 'Search YouTube with ?q= or get video info with ?url=.',
            params: [
                { name: 'q', required: false, description: 'Search query', example: 'lofi music' },
                { name: 'url', required: false, description: 'YouTube video URL', example: 'https://youtu.be/dQw4w9WgXcQ' },
                { name: 'limit', required: false, description: 'Max search results (default 10)', example: '10' }
            ],
            handler: async (req, res) => {
                const { q: query, url, limit } = getParams(req);

                if (!query && !url) {
                    return res.status(400).json({ success: false, error: 'MISSING_Q_OR_URL' });
                }

                try {
                    // ===== Video info by URL =====
                    if (url) {
                        const videoId = getVideoId(url);
                        if (!videoId) {
                            return res.status(400).json({ success: false, error: 'INVALID_YOUTUBE_URL' });
                        }

                        const v = await yts({ videoId });
                        if (!v || !v.title) {
                            return res.status(404).json({ success: false, error: 'VIDEO_NOT_FOUND_OR_BLOCKED' });
                        }

                        return res.json({
                            success: true,
                            video: {
                                title: v.title,
                                description: v.description,
                                url: v.url || `https://youtu.be/${videoId}`,
                                videoId: v.videoId || videoId,
                                duration: v.duration?.timestamp || v.timestamp,
                                seconds: v.duration?.seconds ?? v.seconds,
                                views: v.views,
                                genre: v.genre,
                                uploadDate: v.uploadDate,
                                uploadedAt: v.ago,
                                author: v.author?.name,
                                authorUrl: v.author?.url,
                                thumbnail: v.thumbnail || v.image
                            }
                        });
                    }

                    // ===== Search =====
                    const max = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 50);
                    const data = await yts(String(query));
                    const videos = (data.videos || []).slice(0, max).map(v => ({
                        title: v.title,
                        url: v.url,
                        videoId: v.videoId,
                        duration: v.timestamp,
                        seconds: v.seconds,
                        views: v.views,
                        uploadedAt: v.ago,
                        author: v.author?.name,
                        authorUrl: v.author?.url,
                        thumbnail: v.thumbnail
                    }));

                    if (!videos.length) {
                        return res.status(404).json({ success: false, error: 'NO_RESULTS_OR_BLOCKED' });
                    }

                    return res.json({ success: true, query, total: videos.length, videos });
                } catch (err) {
                    console.error('YtSearch error:', err);
                    const msg = String(err && err.message ? err.message : err).split('\n')[0];
                    const hint = /header overflow/i.test(msg)
                        ? 'Start node with --max-http-header-size=81920 (see ecosystem.config.js node_args), then pm2 delete + pm2 start.'
                        : undefined;
                    return res.status(500).json({ success: false, error: 'FETCH_FAILED', message: msg, hint });
                }
            }
        }
    ]
};
