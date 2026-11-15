const axios = require('axios');

class YouTubeDownloader {
    constructor() {
        this.baseUrl = 'https://p.savenow.to';
        this.headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0',
            'Accept': '*/*',
            'Accept-Language': 'en-US,en;q=0.5',
            'Referer': 'https://y2down.cc/',
            'Origin': 'https://y2down.cc',
            'Sec-Fetch-Dest': 'empty',
            'Sec-Fetch-Mode': 'cors',
            'Sec-Fetch-Site': 'cross-site',
            'Priority': 'u=4',
            'Pragma': 'no-cache',
            'Cache-Control': 'no-cache'
        };

        this.audioFormats = ['mp3', 'm4a', 'webm', 'aac', 'flac', 'opus', 'ogg', 'wav'];
        this.videoFormats = ['4k', '1440', '1080', '720', '480', '320', '240', '144'];
        this.supportedFormats = [...this.audioFormats, ...this.videoFormats];
    }

    isYouTubeUrl(url) {
        try {
            const host = new URL(url).hostname.replace(/^www\.|^m\.|^music\./, '');
            return host === 'youtube.com' || host === 'youtu.be';
        } catch {
            return false;
        }
    }

    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    async requestDownload(youtubeUrl, format) {
        const response = await axios.get(`${this.baseUrl}/ajax/download.php`, {
            params: {
                copyright: '0',
                format,
                url: youtubeUrl,
                api: 'dfcb6d76f2f6a9894gjkege8a4ab232222'
            },
            headers: this.headers,
            timeout: 30000
        });

        const data = response.data;
        if (!data || !data.progress_url) {
            const err = new Error('Upstream did not return a progress_url');
            err.raw = data;
            throw err;
        }

        return {
            progress_url: data.progress_url,
            title: data.info?.title || null,
            image: data.info?.image || null
        };
    }

    async checkProgress(progressUrl, maxAttempts = 25, delay = 2000) {
        let lastError = null;

        for (let i = 0; i < maxAttempts; i++) {
            try {
                const { data } = await axios.get(progressUrl, { headers: this.headers, timeout: 30000 });

                if (data.download_url && data.download_url.trim() !== '') {
                    return data.download_url;
                }

                const text = (data.text || '').toLowerCase();
                if (data.error || ((data.success || 0) === 0 && text.includes('error'))) {
                    const err = new Error(data.message || data.text || 'Upstream conversion error');
                    err.raw = data;
                    err.fatal = true;
                    throw err;
                }
            } catch (error) {
                if (error.fatal) throw error;
                lastError = error;
            }
            await this.sleep(delay);
        }

        const err = new Error(lastError ? `Timeout: ${lastError.message}` : 'Timeout: conversion took too long');
        err.timeout = true;
        throw err;
    }

    // Returns an error object, or null when both inputs are fine.
    validate(youtubeUrl, format) {
        if (!this.supportedFormats.includes(format)) {
            return {
                success: false,
                error: 'FORMAT_INVALID',
                message: `Invalid format. Use one of: ${this.supportedFormats.join(', ')}`
            };
        }
        if (!this.isYouTubeUrl(youtubeUrl)) {
            return { success: false, error: 'INVALID_URL', message: 'Invalid YouTube URL.' };
        }
        return null;
    }

    async scrape(youtubeUrl, format = '720') {
        const startTime = Date.now();

        const bad = this.validate(youtubeUrl, format);
        if (bad) return bad;

        try {
            const info = await this.requestDownload(youtubeUrl, format);
            const downloadUrl = await this.checkProgress(info.progress_url);

            return {
                success: true,
                title: info.title,
                thumbnail: info.image,
                format,
                type: this.audioFormats.includes(format) ? 'audio' : 'video',
                downloadUrl,
                duration: `${((Date.now() - startTime) / 1000).toFixed(2)}s`
            };
        } catch (error) {
            return {
                success: false,
                error: error.timeout ? 'TIMEOUT' : 'UPSTREAM_FAILED',
                message: error.message,
                raw: error.raw || undefined
            };
        }
    }
}

module.exports = YouTubeDownloader;
