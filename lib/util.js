function cors(req, res, next) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
}

// GET -> query string, POST -> JSON/form body (query string still works too)
function getParams(req) {
    return req.method === 'POST' ? { ...req.query, ...(req.body || {}) } : { ...req.query };
}

module.exports = { cors, getParams };
