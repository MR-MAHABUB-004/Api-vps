// Folders starting with "_" are ignored. To add a new API:
//   1. Copy this folder and rename it. The folder name becomes the route
//      (modules/Weather -> /Weather)
//   2. Edit the endpoints below
//   3. Restart the server (pm2 restart api-vps)
// The dashboard at "/" picks it up automatically.
const { getParams } = require('../../lib/util');

module.exports = {
    description: 'What this module does.',
    endpoints: [
        {
            method: ['GET', 'POST'],          // one method or several
            path: '/',                        // -> /ModuleName
            description: 'What this endpoint returns.',
            params: [
                { name: 'q', required: true, description: 'Search text', example: 'hello' }
                // { name: 'type', default: 'a', options: ['a', 'b'] }   <- shows a dropdown
            ],
            handler: async (req, res) => {
                const { q } = getParams(req);
                if (!q) return res.status(400).json({ success: false, error: 'MISSING_Q' });
                res.json({ success: true, q });
            }
        }
    ]
};
