const express = require('express');
const router = express.Router();
const db = require('../config/database');
const { isUserAuth } = require('./user');

// Get API settings helper
function getApiConfig() {
    const key = db.prepare("SELECT setting_value FROM settings WHERE setting_key = 'ai33_api_key'").get();
    const base = db.prepare("SELECT setting_value FROM settings WHERE setting_key = 'ai33_api_base'").get();
    return {
        apiKey: key ? key.setting_value : '',
        apiBase: base ? base.setting_value : 'https://api.ai33.pro'
    };
}

// Check user credits
function checkCredits(userId, required = 1) {
    const user = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId);
    return user && user.credits >= required;
}

// Calculate credit cost based on engine + model (matching ai33.pro rates)
// ai33.pro charges approximately: ElevenLabs standard ~1.12/char, flash ~0.56/char, Edge ~0.35/char, MiniMax ~1.0/char, MiniMax HD ~1.12/char
function calculateCreditCost(engine, model, textLength) {
    let creditsPerChar = 1.12; // default ElevenLabs standard
    if (engine === 'elevenlabs') {
        if (model && (model.includes('flash') || model.includes('turbo'))) {
            creditsPerChar = 0.56; // 50% cheaper
        }
    } else if (engine === 'minimax') {
        creditsPerChar = 1.0;
        if (model === 'speech-2.8-hd') {
            creditsPerChar = 1.12; // HD costs more
        }
    } else if (engine === 'edge') {
        creditsPerChar = 0.35; // 65% cheaper
    }
    return Math.max(1, Math.ceil(textLength * creditsPerChar));
}

// Deduct credits and log usage (with engine/model/voice tracking)
function deductAndLog(userId, serviceType, creditsUsed, taskId, inputText, status, resultUrl, errorMsg, engine, model, voiceName) {
    db.prepare('UPDATE users SET credits = credits - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(creditsUsed, userId);
    db.prepare(
        'INSERT INTO usage_logs (user_id, service_type, credits_used, task_id, input_text, status, result_url, error_message, engine, model, voice_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(userId, serviceType, creditsUsed, taskId, inputText, status, resultUrl, errorMsg, engine || null, model || null, voiceName || null);
}

// =============================================
// POLL TASK RESULT — wait for async task to finish
// ai33.pro returns task_id, we poll GET /v1/task/$task_id
// =============================================
async function pollTaskResult(apiBase, apiKey, taskId, maxWaitMs = 90000) {
    const pollInterval = 2000; // 2 seconds
    const maxAttempts = Math.ceil(maxWaitMs / pollInterval);

    for (let i = 0; i < maxAttempts; i++) {
        await new Promise(r => setTimeout(r, pollInterval));

        try {
            const resp = await fetch(`${apiBase}/v1/task/${taskId}`, {
                headers: { 'xi-api-key': apiKey }
            });
            const result = await resp.json();

            console.log(`[Poll ${i + 1}/${maxAttempts}] Task ${taskId}: status=${result.status}`);

            // Check various done states
            if (result.status === 'done' || result.status === 'completed' || result.status === 'success') {
                console.log(`[Poll] Task done! Full response:`, JSON.stringify(result).substring(0, 1000));
                return { success: true, data: result };
            }

            // If audio_url is present, it's done
            if (result.audio_url || result.result_url || result.download_url || result.media_url) {
                return { success: true, data: result };
            }

            // Check for failure
            if (result.status === 'failed' || result.status === 'error') {
                return { success: false, message: result.message || result.error || 'Task failed', data: result };
            }
        } catch (e) {
            console.error(`Poll error for task ${taskId}:`, e.message);
        }
    }

    return { success: false, message: 'Task timed out after ' + (maxWaitMs / 1000) + 's' };
}

// Helper: extract audio URL from various response formats
function extractAudioUrl(data) {
    if (!data) return null;
    // Direct top-level keys
    if (data.audio_url) return data.audio_url;
    if (data.result_url) return data.result_url;
    if (data.download_url) return data.download_url;
    if (data.media_url) return data.media_url;
    if (data.url) return data.url;
    // Nested in .result
    if (data.result) {
        if (typeof data.result === 'string' && data.result.startsWith('http')) return data.result;
        if (data.result.audio_url) return data.result.audio_url;
        if (data.result.url) return data.result.url;
        if (data.result.download_url) return data.result.download_url;
        if (data.result.media_url) return data.result.media_url;
    }
    // Nested in .data
    if (data.data) {
        if (data.data.audio_url) return data.data.audio_url;
        if (data.data.url) return data.data.url;
        if (data.data.result_url) return data.data.result_url;
    }
    // Nested in .output
    if (data.output) {
        if (typeof data.output === 'string' && data.output.startsWith('http')) return data.output;
        if (data.output.audio_url) return data.output.audio_url;
        if (data.output.url) return data.output.url;
    }
    // Nested in .response
    if (data.response) {
        if (data.response.audio_url) return data.response.audio_url;
        if (data.response.url) return data.response.url;
    }
    // Try to find any URL that looks like audio
    const jsonStr = JSON.stringify(data);
    const urlMatch = jsonStr.match(/"(https?:\/\/[^"]+\.(mp3|wav|ogg|m4a|aac)[^"]*)"/i);
    if (urlMatch) return urlMatch[1];
    return null;
}

// =============================================
// VOICE CATALOG — ElevenLabs + MiniMax + Edge
// =============================================

const VOICE_CATALOG = {
    elevenlabs: [
        // Male voices
        { voice_id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam', gender: 'male', accent: 'American', age: 'young', description: 'Deep, dominant, confident narration voice', preview: true },
        { voice_id: 'pqHfZKP75CvOlQylNhV4', name: 'Bill', gender: 'male', accent: 'American', age: 'old', description: 'Wise, mature, authoritative voice', preview: true },
        { voice_id: 'nPczCjzI2devNBz1zQrb', name: 'Brian', gender: 'male', accent: 'American', age: 'middle-aged', description: 'Deep, resonant narration voice', preview: true },
        { voice_id: 'N2lVS1w4EtoT3dr4eOWO', name: 'Callum', gender: 'male', accent: 'Transatlantic', age: 'middle-aged', description: 'Intense, husky character voice', preview: true },
        { voice_id: 'IKne3meq5aSn9XLyUdCD', name: 'Charlie', gender: 'male', accent: 'Australian', age: 'middle-aged', description: 'Casual, energetic conversational voice', preview: true },
        { voice_id: 'iP95p4xoKVk53GoZ742B', name: 'Chris', gender: 'male', accent: 'American', age: 'middle-aged', description: 'Charming, casual voice', preview: true },
        { voice_id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel', gender: 'male', accent: 'British', age: 'middle-aged', description: 'Steady, authoritative news anchor voice', preview: true },
        { voice_id: 'cjVigY5qzO86Huf0OWal', name: 'Eric', gender: 'male', accent: 'American', age: 'middle-aged', description: 'Smooth, friendly corporate voice', preview: true },
        { voice_id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', gender: 'male', accent: 'British', age: 'middle-aged', description: 'Warm, storytelling voice', preview: true },
        { voice_id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam', gender: 'male', accent: 'American', age: 'young', description: 'Energetic social media voice', preview: true },
        { voice_id: 'bIHbv24MWmeRgasZH58o', name: 'Will', gender: 'male', accent: 'American', age: 'young', description: 'Relaxed, friendly podcast voice', preview: true },
        // Female voices
        { voice_id: 'Xb7hH8MSUJpSbSDYk0k2', name: 'Alice', gender: 'female', accent: 'British', age: 'middle-aged', description: 'Clear, confident educator voice', preview: true },
        { voice_id: 'EXAVITQu4vr4xnSDxMaL', name: 'Bella', gender: 'female', accent: 'American', age: 'young', description: 'Soft, professional narration voice', preview: true },
        { voice_id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica', gender: 'female', accent: 'American', age: 'young', description: 'Playful, expressive commercial voice', preview: true },
        { voice_id: 'pFZP5JQG7iQjIQuC4Bku', name: 'Lily', gender: 'female', accent: 'British', age: 'middle-aged', description: 'Velvety, warm narration voice', preview: true },
        { voice_id: 'FGY2WhTYpPnrIDTdsKH5', name: 'Laura', gender: 'female', accent: 'American', age: 'young', description: 'Enthusiastic, upbeat presentation voice', preview: true },
        { voice_id: 'XrExE9yKIg1WjnnlVkGX', name: 'Matilda', gender: 'female', accent: 'American', age: 'middle-aged', description: 'Knowledgeable, warm explainer voice', preview: true },
        { voice_id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah', gender: 'female', accent: 'American', age: 'young', description: 'Reassuring, soft customer service voice', preview: true },
    ],
    minimax: [
        // Male voices
        { voice_id: 'Wise_Man', name: 'Captivating Storyteller', gender: 'male', accent: 'American', age: 'old', description: 'Senior, captivating storytelling voice' },
        { voice_id: 'Friendly_Person', name: 'Explanatory Man', gender: 'male', accent: 'American', age: 'middle-aged', description: 'Friendly, clear explanation voice' },
        { voice_id: 'Inspirational_girl', name: 'Magnetic-voiced Male', gender: 'male', accent: 'American', age: 'young', description: 'Magnetic, inspiring voice' },
        { voice_id: 'Deep_Voice_Man', name: 'Trustworthy Man', gender: 'male', accent: 'American', age: 'middle-aged', description: 'Deep, trustworthy and reliable voice' },
        { voice_id: 'Calm_Man', name: 'Mature Partner', gender: 'male', accent: 'British', age: 'middle-aged', description: 'Mature, calm and composed voice' },
        { voice_id: 'Narrator_Man', name: 'Insightful Speaker', gender: 'male', accent: 'American', age: 'middle-aged', description: 'Clear narration and insight voice' },
        // Female voices
        { voice_id: 'Determined_Girl', name: 'Bossy Lady', gender: 'female', accent: 'American', age: 'young', description: 'Strong, determined female voice' },
        { voice_id: 'Gentle_Woman', name: 'Graceful Lady', gender: 'female', accent: 'British', age: 'middle-aged', description: 'Graceful, gentle and elegant voice' },
        { voice_id: 'Soft_Girl', name: 'Whispering Girl', gender: 'female', accent: 'American', age: 'young', description: 'ASMR whispering soft voice' },
        { voice_id: 'Emotional_Girl', name: 'Upset Girl', gender: 'female', accent: 'American', age: 'young', description: 'Emotional, expressive voice' },
        { voice_id: 'News_Woman', name: 'Captivating Female', gender: 'female', accent: 'American', age: 'middle-aged', description: 'Professional news anchor voice' },
        { voice_id: 'Calm_Woman', name: 'Calm Woman', gender: 'female', accent: 'British', age: 'middle-aged', description: 'Soothing, calm and composed voice' },
    ],
    edge: [
        // Popular Edge TTS voices
        { voice_id: 'en-US-AriaNeural', name: 'Aria', gender: 'female', accent: 'American', age: 'young', description: 'Natural, versatile American female' },
        { voice_id: 'en-US-GuyNeural', name: 'Guy', gender: 'male', accent: 'American', age: 'middle-aged', description: 'Friendly American male' },
        { voice_id: 'en-US-JennyNeural', name: 'Jenny', gender: 'female', accent: 'American', age: 'young', description: 'Warm, approachable female voice' },
        { voice_id: 'en-GB-SoniaNeural', name: 'Sonia', gender: 'female', accent: 'British', age: 'middle-aged', description: 'Professional British female' },
        { voice_id: 'en-GB-RyanNeural', name: 'Ryan', gender: 'male', accent: 'British', age: 'middle-aged', description: 'Clear British male voice' },
        { voice_id: 'en-AU-NatashaNeural', name: 'Natasha', gender: 'female', accent: 'Australian', age: 'young', description: 'Friendly Australian female' },
        { voice_id: 'en-AU-WilliamNeural', name: 'William', gender: 'male', accent: 'Australian', age: 'middle-aged', description: 'Professional Australian male' },
        { voice_id: 'ur-PK-AsadNeural', name: 'Asad (Urdu)', gender: 'male', accent: 'Pakistani', age: 'middle-aged', description: 'Urdu Pakistani male voice' },
        { voice_id: 'ur-PK-UzmaNeural', name: 'Uzma (Urdu)', gender: 'female', accent: 'Pakistani', age: 'middle-aged', description: 'Urdu Pakistani female voice' },
        { voice_id: 'hi-IN-MadhurNeural', name: 'Madhur (Hindi)', gender: 'male', accent: 'Indian', age: 'middle-aged', description: 'Hindi male voice' },
        { voice_id: 'hi-IN-SwaraNeural', name: 'Swara (Hindi)', gender: 'female', accent: 'Indian', age: 'young', description: 'Hindi female voice' },
        { voice_id: 'ar-SA-HamedNeural', name: 'Hamed (Arabic)', gender: 'male', accent: 'Arabic', age: 'middle-aged', description: 'Arabic male voice' },
        { voice_id: 'ar-SA-ZariyahNeural', name: 'Zariyah (Arabic)', gender: 'female', accent: 'Arabic', age: 'young', description: 'Arabic female voice' },
    ]
};

// =============================================
// GET VOICES LIST (returns catalog per engine)
// =============================================

router.get('/voices', isUserAuth, async (req, res) => {
    try {
        const engine = req.query.engine || 'all';
        if (engine === 'all') {
            res.json({ success: true, voices: VOICE_CATALOG });
        } else {
            res.json({ success: true, voices: VOICE_CATALOG[engine] || [] });
        }
    } catch (err) {
        console.error('Voices error:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch voices' });
    }
});

// =============================================
// GENERATION HISTORY (last 7 days, persistent)
// =============================================

router.get('/history', isUserAuth, (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const offset = (page - 1) * limit;
        const serviceFilter = req.query.service || null;

        let whereClause = `WHERE user_id = ? AND created_at >= datetime('now', '-7 days') AND result_url IS NOT NULL AND status = 'done'`;
        const params = [req.session.userId];

        if (serviceFilter) {
            whereClause += ' AND service_type = ?';
            params.push(serviceFilter);
        }

        const total = db.prepare(`SELECT COUNT(*) as c FROM usage_logs ${whereClause}`).get(...params).c;
        const logs = db.prepare(
            `SELECT id, service_type, credits_used, input_text, result_url, engine, model, voice_name, created_at FROM usage_logs ${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`
        ).all(...params, limit, offset);

        res.json({ success: true, history: logs, total, page, limit });
    } catch (err) {
        console.error('History error:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch history' });
    }
});

// =============================================
// TEXT TO SPEECH (with async polling)
// =============================================

router.post('/tts', isUserAuth, async (req, res) => {
    try {
        const { text, voice_id, engine, model, speed, pitch, stability, similarity_boost, style, volume, voice_name } = req.body;
        if (!text) return res.status(400).json({ success: false, message: 'Text is required' });

        const selectedEngine = engine || 'elevenlabs';
        const selectedModel = model || 'eleven_multilingual_v2';
        const creditCost = calculateCreditCost(selectedEngine, selectedModel, text.length);
        if (!checkCredits(req.session.userId, creditCost)) {
            return res.status(403).json({ success: false, message: 'Insufficient credits. Please upgrade your plan.' });
        }

        const config = getApiConfig();
        if (!config.apiKey) {
            return res.status(500).json({ success: false, message: 'API key not configured. Contact admin.' });
        }

        let apiUrl, requestBody;
        const headers = {
            'Content-Type': 'application/json',
            'xi-api-key': config.apiKey
        };

        console.log(`[TTS] Engine: ${selectedEngine}, Voice: ${voice_id}, Model: ${selectedModel}, Text length: ${text.length}, Cost: ${creditCost}`);

        if (selectedEngine === 'elevenlabs') {
            const vid = voice_id || 'pNInz6obpgDQGcFmaJgB';
            apiUrl = `${config.apiBase}/v1/text-to-speech/${vid}`;
            requestBody = {
                text,
                model_id: model || 'eleven_multilingual_v2',
                voice_settings: {
                    stability: typeof stability === 'number' ? stability : 0.5,
                    similarity_boost: typeof similarity_boost === 'number' ? similarity_boost : 0.75,
                    style: typeof style === 'number' ? style : 0.0,
                    use_speaker_boost: true
                }
            };
            if (speed && speed !== 1) requestBody.speed = speed;
        } else if (selectedEngine === 'minimax') {
            apiUrl = `${config.apiBase}/v1m/task/text-to-speech`;
            requestBody = {
                text,
                model: model || 'speech-2.8',
                voice_setting: {
                    timbre_id: voice_id || 'Wise_Man',
                    speed: speed || 1.0
                }
            };
            if (typeof pitch === 'number' && pitch !== 0) requestBody.voice_setting.pitch = pitch;
            if (typeof volume === 'number' && volume !== 1) requestBody.voice_setting.vol = volume;
        } else if (selectedEngine === 'edge') {
            apiUrl = `${config.apiBase}/v1e/task/text-to-speech`;
            requestBody = {
                text,
                voice_id: voice_id || 'en-US-AriaNeural',
                speed: speed || 1.0
            };
        } else {
            return res.status(400).json({ success: false, message: 'Invalid engine' });
        }

        console.log(`[TTS] Calling: ${apiUrl}`);
        const response = await fetch(apiUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(requestBody)
        });

        console.log(`[TTS] Response status: ${response.status}, content-type: ${response.headers.get('content-type')}`);
        const contentType = response.headers.get('content-type') || '';

        // If direct audio binary returned (some ElevenLabs calls)
        if (contentType.includes('audio/')) {
            const audioBuffer = await response.arrayBuffer();
            const base64Audio = Buffer.from(audioBuffer).toString('base64');
            const mimeType = contentType.split(';')[0].trim();
            const audioDataUrl = `data:${mimeType};base64,${base64Audio}`;

            deductAndLog(req.session.userId, 'tts', creditCost, null, text.substring(0, 200), 'done', null, null, selectedEngine, selectedModel, voice_name);
            return res.json({
                success: true,
                data: { audio_base64: audioDataUrl, engine: selectedEngine },
                credits_used: creditCost
            });
        }

        // JSON response — likely has task_id for async processing
        const data = await response.json();
        console.log(`[TTS] API response:`, JSON.stringify(data).substring(0, 500));

        // If audio_url provided directly, return it
        const directUrl = extractAudioUrl(data);
        if (directUrl) {
            deductAndLog(req.session.userId, 'tts', creditCost, data.task_id || null, text.substring(0, 200), 'done', directUrl, null, selectedEngine, selectedModel, voice_name);
            return res.json({
                success: true,
                data: { audio_url: directUrl, task_id: data.task_id, engine: selectedEngine },
                credits_used: creditCost
            });
        }

        // If task_id returned, poll for result
        if (data.task_id) {
            console.log(`[TTS] Got task_id: ${data.task_id}, polling for result...`);
            const pollResult = await pollTaskResult(config.apiBase, config.apiKey, data.task_id, 90000);

            if (pollResult.success) {
                const audioUrl = extractAudioUrl(pollResult.data);
                console.log(`[TTS] Poll success! Audio URL: ${audioUrl}`);
                deductAndLog(req.session.userId, 'tts', creditCost, data.task_id, text.substring(0, 200), 'done', audioUrl, null, selectedEngine, selectedModel, voice_name);
                return res.json({
                    success: true,
                    data: { audio_url: audioUrl, task_id: data.task_id, engine: selectedEngine, task_data: pollResult.data },
                    credits_used: creditCost
                });
            } else {
                console.log(`[TTS] Poll failed: ${pollResult.message}`);
                deductAndLog(req.session.userId, 'tts', 0, data.task_id, text.substring(0, 200), 'failed', null, pollResult.message, selectedEngine, selectedModel, voice_name);
                return res.json({ success: false, message: pollResult.message || 'Generation timed out', data: pollResult.data });
            }
        }

        // Check for error responses
        if (data.detail || data.error || data.message) {
            const errMsg = data.detail || data.error || data.message;
            console.log(`[TTS] API error: ${errMsg}`);
            deductAndLog(req.session.userId, 'tts', 0, null, text.substring(0, 200), 'failed', null, errMsg);
            return res.json({ success: false, message: errMsg, data });
        }

        // Fallback — unknown response format
        console.log(`[TTS] Unknown response format, returning raw data`);
        deductAndLog(req.session.userId, 'tts', creditCost, null, text.substring(0, 200), 'done', null, null);
        res.json({ success: true, data, credits_used: creditCost });

    } catch (err) {
        console.error('TTS error:', err);
        res.status(500).json({ success: false, message: 'Server error: ' + err.message });
    }
});

// =============================================
// TEXT TO DIALOGUE
// =============================================

router.post('/dialogue', isUserAuth, async (req, res) => {
    try {
        const { dialogues, model } = req.body;
        if (!dialogues || !dialogues.length) {
            return res.status(400).json({ success: false, message: 'Dialogues are required' });
        }

        const creditCost = dialogues.length * 2;
        if (!checkCredits(req.session.userId, creditCost)) {
            return res.status(403).json({ success: false, message: 'Insufficient credits' });
        }

        const config = getApiConfig();

        const response = await fetch(`${config.apiBase}/v1/text-to-speech`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'xi-api-key': config.apiKey
            },
            body: JSON.stringify({ dialogues, model: model || 'eleven_multilingual_v2' })
        });

        const data = await response.json();
        console.log('[Dialogue] API response:', JSON.stringify(data).substring(0, 300));

        const directUrl = extractAudioUrl(data);
        if (directUrl) {
            deductAndLog(req.session.userId, 'dialogue', creditCost, data.task_id || null, JSON.stringify(dialogues).substring(0, 200), 'done', directUrl, null);
            return res.json({ success: true, data: { audio_url: directUrl, task_id: data.task_id }, credits_used: creditCost });
        }

        if (data.task_id) {
            console.log(`[Dialogue] Polling task ${data.task_id}...`);
            const pollResult = await pollTaskResult(config.apiBase, config.apiKey, data.task_id, 90000);
            if (pollResult.success) {
                const audioUrl = extractAudioUrl(pollResult.data);
                deductAndLog(req.session.userId, 'dialogue', creditCost, data.task_id, JSON.stringify(dialogues).substring(0, 200), 'done', audioUrl, null);
                return res.json({ success: true, data: { audio_url: audioUrl, task_id: data.task_id, task_data: pollResult.data }, credits_used: creditCost });
            } else {
                deductAndLog(req.session.userId, 'dialogue', 0, data.task_id, JSON.stringify(dialogues).substring(0, 200), 'failed', null, pollResult.message);
                return res.json({ success: false, message: pollResult.message || 'Generation timed out' });
            }
        }

        deductAndLog(req.session.userId, 'dialogue', 0, null, JSON.stringify(dialogues).substring(0, 200), 'failed', null, data.message || 'API error');
        res.json({ success: false, message: data.message || data.detail || 'Dialogue generation failed', data });
    } catch (err) {
        console.error('Dialogue error:', err);
        res.status(500).json({ success: false, message: 'Server error: ' + err.message });
    }
});

// =============================================
// CLONE VOICE (with file upload via multer)
// =============================================

const multer = require('multer');
const path = require('path');
const fs = require('fs');
const FormData = require('form-data');

// Ensure uploads directory exists
const uploadsDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const cloneUpload = multer({
    dest: uploadsDir,
    limits: { fileSize: 20 * 1024 * 1024 }, // 20MB max
    fileFilter: (req, file, cb) => {
        const allowed = ['.mp3', '.wav', '.m4a', '.ogg', '.webm'];
        const ext = path.extname(file.originalname).toLowerCase();
        if (allowed.includes(ext)) {
            cb(null, true);
        } else {
            cb(new Error('Only audio files (mp3, wav, m4a, ogg, webm) are supported'));
        }
    }
});

// Clone a voice — 333 credits (matching ai33.pro)
router.post('/clone-voice', isUserAuth, cloneUpload.single('file'), async (req, res) => {
    try {
        const { voice_name, language_tag, gender_tag, need_noise_reduction, preview_text } = req.body;
        if (!voice_name) return res.status(400).json({ success: false, message: 'Voice name is required' });
        if (!req.file) return res.status(400).json({ success: false, message: 'Audio file is required' });

        const creditCost = 333;
        if (!checkCredits(req.session.userId, creditCost)) {
            // Clean up uploaded file
            fs.unlinkSync(req.file.path);
            return res.status(403).json({ success: false, message: 'Insufficient credits. Voice cloning costs 333 credits.' });
        }

        const config = getApiConfig();
        if (!config.apiKey) {
            fs.unlinkSync(req.file.path);
            return res.status(500).json({ success: false, message: 'API key not configured. Contact admin.' });
        }

        // Build multipart form data for ai33.pro API
        const formData = new FormData();
        formData.append('file', fs.createReadStream(req.file.path), {
            filename: req.file.originalname || 'voice_sample.mp3',
            contentType: req.file.mimetype || 'audio/mpeg'
        });
        formData.append('voice_name', voice_name);
        if (language_tag) formData.append('language_tag', language_tag);
        if (gender_tag) formData.append('gender_tag', gender_tag);
        if (need_noise_reduction !== undefined) formData.append('need_noise_reduction', need_noise_reduction === 'true' || need_noise_reduction === true ? 'true' : 'false');
        if (preview_text) formData.append('preview_text', preview_text);

        console.log(`[Clone] Cloning voice "${voice_name}" with file: ${req.file.originalname} (${(req.file.size / 1024).toFixed(1)}KB)`);

        const response = await fetch(`${config.apiBase}/v1m/voice/clone`, {
            method: 'POST',
            headers: {
                'xi-api-key': config.apiKey,
                ...formData.getHeaders()
            },
            body: formData
        });

        const data = await response.json();
        console.log('[Clone] API response:', JSON.stringify(data).substring(0, 500));

        // Clean up uploaded file
        try { fs.unlinkSync(req.file.path); } catch (e) { /* ignore */ }

        if (data.voice_id || data.success || data.status === 'success') {
            deductAndLog(req.session.userId, 'clone_voice', creditCost, null, `Clone: ${voice_name}`, 'done', null, null, 'minimax', null, voice_name);
            res.json({
                success: true,
                data: { voice_id: data.voice_id, voice_name, ...data },
                credits_used: creditCost,
                message: `Voice "${voice_name}" cloned successfully!`
            });
        } else if (data.task_id) {
            // Async clone — poll for result
            console.log(`[Clone] Polling task ${data.task_id}...`);
            const pollResult = await pollTaskResult(config.apiBase, config.apiKey, data.task_id, 120000);
            if (pollResult.success) {
                deductAndLog(req.session.userId, 'clone_voice', creditCost, data.task_id, `Clone: ${voice_name}`, 'done', null, null, 'minimax', null, voice_name);
                res.json({
                    success: true,
                    data: { ...pollResult.data, voice_name },
                    credits_used: creditCost,
                    message: `Voice "${voice_name}" cloned successfully!`
                });
            } else {
                deductAndLog(req.session.userId, 'clone_voice', 0, data.task_id, `Clone: ${voice_name}`, 'failed', null, pollResult.message, 'minimax', null, voice_name);
                res.json({ success: false, message: pollResult.message || 'Voice cloning timed out' });
            }
        } else {
            deductAndLog(req.session.userId, 'clone_voice', 0, null, `Clone: ${voice_name}`, 'failed', null, data.message || data.detail || 'API error', 'minimax', null, voice_name);
            res.json({ success: false, message: data.message || data.detail || 'Voice cloning failed', data });
        }
    } catch (err) {
        // Clean up uploaded file on error
        if (req.file && req.file.path) try { fs.unlinkSync(req.file.path); } catch (e) { /* ignore */ }
        console.error('Clone voice error:', err);
        res.status(500).json({ success: false, message: 'Server error: ' + err.message });
    }
});

// List cloned voices
router.get('/clone-voices', isUserAuth, async (req, res) => {
    try {
        const config = getApiConfig();
        const response = await fetch(`${config.apiBase}/v1m/voice/clone`, {
            headers: { 'xi-api-key': config.apiKey }
        });
        const data = await response.json();
        res.json({ success: true, voices: data.voices || data.data || data || [] });
    } catch (err) {
        console.error('List clone voices error:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch cloned voices' });
    }
});

// Delete cloned voice
router.delete('/clone-voice/:voiceId', isUserAuth, async (req, res) => {
    try {
        const config = getApiConfig();
        const response = await fetch(`${config.apiBase}/v1m/voice/clone/${req.params.voiceId}`, {
            method: 'DELETE',
            headers: { 'xi-api-key': config.apiKey }
        });
        const data = await response.json();
        res.json({ success: true, message: 'Voice deleted', data });
    } catch (err) {
        console.error('Delete clone voice error:', err);
        res.status(500).json({ success: false, message: 'Failed to delete voice' });
    }
});

// =============================================
// AUTO DUBBING
// =============================================

router.post('/dubbing', isUserAuth, async (req, res) => {
    try {
        const { source_url, source_language, target_language } = req.body;
        if (!source_url || !target_language) {
            return res.status(400).json({ success: false, message: 'Source URL and target language required' });
        }

        const creditCost = 20;
        if (!checkCredits(req.session.userId, creditCost)) {
            return res.status(403).json({ success: false, message: 'Insufficient credits' });
        }

        const config = getApiConfig();

        const response = await fetch(`${config.apiBase}/v1/task/dubbing`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'xi-api-key': config.apiKey
            },
            body: JSON.stringify({
                source_url,
                source_language: source_language || 'auto',
                target_language
            })
        });

        const responseText = await response.text();
        let data;
        try {
            data = JSON.parse(responseText);
        } catch (parseErr) {
            console.error('[Dubbing] Non-JSON response:', responseText.substring(0, 200));
            return res.status(500).json({ success: false, message: 'Dubbing API returned invalid response. Status: ' + response.status });
        }
        console.log('[Dubbing] API response:', JSON.stringify(data).substring(0, 300));

        const directUrl = extractAudioUrl(data);
        if (directUrl) {
            deductAndLog(req.session.userId, 'dubbing', creditCost, data.task_id || null, `Dub: ${source_language || 'auto'} → ${target_language}`, 'done', directUrl, null);
            return res.json({ success: true, data: { result_url: directUrl, task_id: data.task_id }, credits_used: creditCost });
        }

        if (data.task_id) {
            console.log(`[Dubbing] Polling task ${data.task_id}...`);
            const pollResult = await pollTaskResult(config.apiBase, config.apiKey, data.task_id, 120000);
            if (pollResult.success) {
                const resultUrl = extractAudioUrl(pollResult.data);
                deductAndLog(req.session.userId, 'dubbing', creditCost, data.task_id, `Dub: ${source_language || 'auto'} → ${target_language}`, 'done', resultUrl, null);
                return res.json({ success: true, data: { result_url: resultUrl, task_id: data.task_id, task_data: pollResult.data }, credits_used: creditCost });
            } else {
                deductAndLog(req.session.userId, 'dubbing', 0, data.task_id, `Dub: ${source_language || 'auto'} → ${target_language}`, 'failed', null, pollResult.message);
                return res.json({ success: false, message: pollResult.message || 'Dubbing timed out' });
            }
        }

        deductAndLog(req.session.userId, 'dubbing', 0, null, `Dub: ${source_language || 'auto'} → ${target_language}`, 'failed', null, data.message || 'API error');
        res.json({ success: false, message: data.message || data.detail || 'Dubbing failed', data });
    } catch (err) {
        console.error('Dubbing error:', err);
        res.status(500).json({ success: false, message: 'Server error: ' + err.message });
    }
});

// =============================================
// GET TASK STATUS (check async job result)
// =============================================

router.get('/task/:taskId', isUserAuth, async (req, res) => {
    try {
        const config = getApiConfig();
        const response = await fetch(`${config.apiBase}/v1/task/${req.params.taskId}`, {
            headers: { 'xi-api-key': config.apiKey }
        });
        const data = await response.json();
        res.json({ success: true, data });
    } catch (err) {
        console.error('Task status error:', err);
        res.status(500).json({ success: false, message: 'Failed to get task status' });
    }
});

// ==================== IMAGE GENERATION ====================

// GET /api/ai/image-models — fetch available models from ai33.pro
router.get('/image-models', isUserAuth, async (req, res) => {
    try {
        const config = getApiConfig();
        const response = await fetch(`${config.apiBase}/v1i/models`, {
            headers: { 'xi-api-key': config.apiKey }
        });
        const data = await response.json();
        if (data.success) {
            res.json({ success: true, models: data.models });
        } else {
            res.status(500).json({ success: false, message: data.message || 'Failed to fetch models' });
        }
    } catch (err) {
        console.error('Image models error:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch image models' });
    }
});

// POST /api/ai/image-price — get credit cost before generating
router.post('/image-price', isUserAuth, async (req, res) => {
    try {
        const { model_id, generations_count, model_parameters, assets } = req.body;
        if (!model_id) {
            return res.status(400).json({ success: false, message: 'model_id is required' });
        }

        const config = getApiConfig();
        const response = await fetch(`${config.apiBase}/v1i/task/price`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'xi-api-key': config.apiKey
            },
            body: JSON.stringify({
                model_id,
                generations_count: generations_count || 1,
                model_parameters: model_parameters || {},
                assets: assets || 0
            })
        });
        const data = await response.json();
        if (data.success) {
            res.json({ success: true, credits: data.credits });
        } else {
            res.status(400).json({ success: false, message: data.message || 'Price check failed' });
        }
    } catch (err) {
        console.error('Image price error:', err);
        res.status(500).json({ success: false, message: 'Failed to get price' });
    }
});

// POST /api/ai/image-generate — generate image via ai33.pro multipart API + poll for result
router.post('/image-generate', isUserAuth, async (req, res) => {
    try {
        const { prompt, model_id, generations_count, model_parameters } = req.body;

        if (!prompt || !model_id) {
            return res.status(400).json({ success: false, message: 'Prompt and model_id are required' });
        }

        if (prompt.length > 4000) {
            return res.status(400).json({ success: false, message: 'Prompt too long (max 4000 characters)' });
        }

        const config = getApiConfig();

        // Step 1: Get price from API first
        let creditCost = 0;
        try {
            const priceResp = await fetch(`${config.apiBase}/v1i/task/price`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'xi-api-key': config.apiKey
                },
                body: JSON.stringify({
                    model_id,
                    generations_count: parseInt(generations_count) || 1,
                    model_parameters: model_parameters || {}
                })
            });
            const priceData = await priceResp.json();
            if (priceData.success) {
                creditCost = priceData.credits;
            } else {
                return res.status(400).json({ success: false, message: priceData.message || 'Failed to calculate price' });
            }
        } catch (priceErr) {
            console.error('Price check error:', priceErr);
            return res.status(500).json({ success: false, message: 'Failed to calculate image cost' });
        }

        // Step 2: Check user has enough credits
        if (!checkCredits(req.session.userId, creditCost)) {
            return res.status(400).json({ success: false, message: `Not enough credits. Need ${creditCost} credits.` });
        }

        console.log(`[Image Gen] User ${req.session.userId} | Model: ${model_id} | Cost: ${creditCost} credits`);

        // Step 3: Generate image using multipart form data
        // Build form body manually (URLSearchParams works as form-urlencoded)
        const formBody = new URLSearchParams();
        formBody.append('prompt', prompt);
        formBody.append('model_id', model_id);
        formBody.append('generations_count', String(parseInt(generations_count) || 1));
        if (model_parameters) {
            formBody.append('model_parameters', typeof model_parameters === 'string' ? model_parameters : JSON.stringify(model_parameters));
        }

        const genResp = await fetch(`${config.apiBase}/v1i/task/generate-image`, {
            method: 'POST',
            headers: { 'xi-api-key': config.apiKey },
            body: formBody
        });

        const genData = await genResp.json();

        if (!genData.success || !genData.task_id) {
            console.error('[Image Gen] Generate failed:', genData);
            return res.status(500).json({ success: false, message: genData.message || 'Image generation request failed' });
        }

        const taskId = genData.task_id;
        console.log(`[Image Gen] Task created: ${taskId}, estimated credits: ${genData.estimated_credits}`);

        // Step 4: Poll for result
        const pollResult = await pollTaskResult(config.apiBase, config.apiKey, taskId, 120000); // 2 min max

        if (!pollResult.success) {
            // Credits are auto-refunded by ai33 on failure
            deductAndLog(req.session.userId, 'image_gen', 0, taskId, prompt.substring(0, 500), 'failed', null, pollResult.message, null, model_id, null);
            return res.status(500).json({ success: false, message: pollResult.message || 'Image generation failed' });
        }

        // Step 5: Extract images from result
        const taskData = pollResult.data;
        let images = [];

        if (taskData.metadata && taskData.metadata.result_images) {
            images = taskData.metadata.result_images.map(img => ({
                url: img.imageUrl || img.previewUrl,
                preview: img.previewUrl,
                width: img.width,
                height: img.height,
                id: img.id
            }));
        }

        if (images.length === 0) {
            return res.status(500).json({ success: false, message: 'No images in result' });
        }

        // Step 6: Deduct credits and log
        const actualCost = taskData.credit_cost || creditCost;
        deductAndLog(req.session.userId, 'image_gen', actualCost, taskId, prompt.substring(0, 500), 'done', images[0].url, null, null, model_id, null);

        res.json({ success: true, images, task_id: taskId, credits_used: actualCost });

    } catch (err) {
        console.error('Image generation error:', err);
        res.status(500).json({ success: false, message: 'Image generation failed' });
    }
});

// ==================== TTS PRICE ====================
// POST /api/ai/tts-price — calculate TTS credit cost
router.post('/tts-price', isUserAuth, (req, res) => {
    try {
        const { text_length, engine, model } = req.body;
        if (!text_length || text_length < 1) {
            return res.json({ success: true, credits: 0 });
        }
        const cost = calculateCreditCost(engine || 'elevenlabs', model || '', text_length);
        res.json({ success: true, credits: cost });
    } catch (err) {
        console.error('TTS price error:', err);
        res.status(500).json({ success: false, message: 'Failed to calculate price' });
    }
});

// ==================== IMAGE HISTORY ====================
// GET /api/ai/image-history — get past image generation results
router.get('/image-history', isUserAuth, (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 50;
        const offset = (page - 1) * limit;

        const whereClause = `WHERE user_id = ? AND service_type = 'image_gen' AND status = 'done'`;
        const params = [req.session.userId];

        const total = db.prepare(`SELECT COUNT(*) as c FROM usage_logs ${whereClause}`).get(...params).c;
        const logs = db.prepare(
            `SELECT id, credits_used, input_text, result_url, model, task_id, created_at FROM usage_logs ${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`
        ).all(...params, limit, offset);

        res.json({ success: true, history: logs, total, page, limit });
    } catch (err) {
        console.error('Image history error:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch image history' });
    }
});

// ==================== DELETE USAGE LOG ====================
router.delete('/usage/:id', isUserAuth, (req, res) => {
    try {
        const id = parseInt(req.params.id);
        if (!id) return res.status(400).json({ success: false, message: 'Invalid ID' });

        // Only allow deleting own records
        const result = db.prepare('DELETE FROM usage_logs WHERE id = ? AND user_id = ?').run(id, req.session.userId);
        if (result.changes === 0) {
            return res.status(404).json({ success: false, message: 'Record not found' });
        }
        res.json({ success: true, message: 'Deleted' });
    } catch (err) {
        console.error('Delete usage error:', err);
        res.status(500).json({ success: false, message: 'Delete failed' });
    }
});

module.exports = router;
