const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const { pipeline } = require('stream/promises');

// Temporary file cache. Files are downloaded to disk, served by id and
// deleted automatically when their TTL runs out.
class FileCache {
    constructor({ dir, ttlMs = 5 * 60 * 1000, maxBytes = 500 * 1024 * 1024 } = {}) {
        this.dir = dir;
        this.ttlMs = ttlMs;
        this.maxBytes = maxBytes;
        this.entries = new Map();   // id  -> entry
        this.byKey = new Map();     // key -> id
        this.pending = new Map();   // key -> Promise (de-dupes parallel requests)

        fs.rmSync(dir, { recursive: true, force: true }); // leftovers from a previous run
        fs.mkdirSync(dir, { recursive: true });

        this.timer = setInterval(() => this.sweep(), 15 * 1000);
        this.timer.unref();
    }

    sweep() {
        const now = Date.now();
        for (const entry of [...this.entries.values()]) if (entry.expiresAt <= now) this.remove(entry);
    }

    remove(entry) {
        this.entries.delete(entry.id);
        if (this.byKey.get(entry.key) === entry.id) this.byKey.delete(entry.key);
        fs.rm(entry.file, { force: true }, () => {});
    }

    // Returns a live entry or null (expired entries are removed on the spot).
    get(id) {
        const entry = this.entries.get(id);
        if (!entry) return null;
        if (entry.expiresAt <= Date.now()) { this.remove(entry); return null; }
        return entry;
    }

    // Same key within the TTL -> same file, no second download.
    // producer() must resolve { url, headers?, ext, meta? }.
    async getOrCreate(key, producer) {
        const hit = this.get(this.byKey.get(key));
        if (hit) return hit;
        if (this.pending.has(key)) return this.pending.get(key);

        const job = this._create(key, producer).finally(() => this.pending.delete(key));
        this.pending.set(key, job);
        return job;
    }

    async _create(key, producer) {
        const src = await producer();
        const id = crypto.randomBytes(16).toString('hex');
        const file = path.join(this.dir, `${id}.${src.ext}`);
        const part = file + '.part';

        try {
            const res = await axios.get(src.url, {
                responseType: 'stream',
                headers: src.headers,
                timeout: 30000,        // connect / first byte
                maxRedirects: 5,
                maxContentLength: this.maxBytes,
                maxBodyLength: this.maxBytes
            });

            const len = Number(res.headers['content-length']);
            if (len > this.maxBytes) {
                res.data.destroy();
                throw Object.assign(new Error(`File is larger than ${Math.round(this.maxBytes / 1048576)} MB.`), { status: 413 });
            }

            let received = 0;
            res.data.on('data', chunk => {
                received += chunk.length;
                if (received > this.maxBytes) res.data.destroy(new Error('File exceeds the cache size limit.'));
            });
            await pipeline(res.data, fs.createWriteStream(part));
            await fs.promises.rename(part, file);
        } catch (err) {
            fs.rm(part, { force: true }, () => {});
            throw err;
        }

        const size = (await fs.promises.stat(file)).size;
        // TTL starts when the file is ready, so the client always gets the full window.
        const entry = { id, key, file, size, ext: src.ext, meta: src.meta || {}, expiresAt: Date.now() + this.ttlMs };
        this.entries.set(id, entry);
        this.byKey.set(key, id);
        return entry;
    }
}

module.exports = FileCache;
