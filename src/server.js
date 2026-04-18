const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const SteamTotp = require('steam-totp');
const { generateTimeBasedKey, generateFormattedKey } = require('./utils');

const app = express();
const port = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, '..', 'data', 'accounts.json');
const RAW_PATH = path.join(__dirname, '..', 'data', 'raw.txt');
const USERS_PATH = path.join(__dirname, '..', 'data', 'users.json');
const BATCH_ARMOR_PATH = path.join(__dirname, 'scripts', 'batch_armor.js');
const WM_COOKIE = 'acw_tc=1';
const MATRIX_PASSWORD = 'M9#xK2$vP7@qL5*jW8&c';
const siteSessions = new Map();
const batchArmorState = {
    child: null,
    running: false,
    output: '',
    startedAt: null,
    finishedAt: null,
    exitCode: null,
    error: ''
};

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

function getAccounts() {
    const raw = fs.readFileSync(DB_PATH, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
}

function saveAccounts(data) {
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf8');
}

function getUsers() {
    const raw = fs.readFileSync(USERS_PATH, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
}

function validateForgeRawText(rawText) {
    const text = String(rawText || '').replace(/\r\n/g, '\n').trim();

    if (!text) {
        return { success: false, msg: '请粘贴账号数据' };
    }

    const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
    const parsed = [];
    const seen = new Set();

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const parts = line.split('----');

        if (parts.length !== 2 && parts.length !== 4) {
            return { success: false, msg: `第 ${i + 1} 行格式错误，完美用 Steam账号----Steam密码，5E 用 Steam账号----Steam密码----5E账号----5E密码` };
        }

        const username = parts[0].trim();
        const password = parts[1].trim();
        const fiveeUsername = parts.length === 4 ? parts[2].trim() : '';
        const fiveePassword = parts.length === 4 ? parts[3].trim() : '';

        if (!/^[A-Za-z0-9_]{2,64}$/.test(username)) {
            return { success: false, msg: `第 ${i + 1} 行账号格式错误，只允许字母、数字、下划线` };
        }

        if (!password || /\s/.test(password) || password.length > 128) {
            return { success: false, msg: `第 ${i + 1} 行密码格式错误，密码不能为空、不能包含空格且不能超过 128 个字符` };
        }

        if (parts.length === 4 && (!fiveeUsername || /\s/.test(fiveeUsername) || fiveeUsername.length > 128)) {
            return { success: false, msg: `第 ${i + 1} 行 5E账号格式错误，不能为空、不能包含空格且不能超过 128 个字符` };
        }

        if (parts.length === 4 && (!fiveePassword || /\s/.test(fiveePassword) || fiveePassword.length > 128)) {
            return { success: false, msg: `第 ${i + 1} 行 5E密码格式错误，不能为空、不能包含空格且不能超过 128 个字符` };
        }

        if (seen.has(username.toLowerCase())) {
            return { success: false, msg: `第 ${i + 1} 行账号重复：${username}` };
        }

        seen.add(username.toLowerCase());
        parsed.push({ username, password, fiveeUsername, fiveePassword });
    }

    return {
        success: true,
        count: parsed.length,
        normalizedText: parsed.map((account) => {
            if (account.fiveeUsername) {
                return `${account.username}----${account.password}----${account.fiveeUsername}----${account.fiveePassword}`;
            }
            return `${account.username}----${account.password}`;
        }).join('\n')
    };
}

function appendBatchArmorOutput(text) {
    batchArmorState.output += text;

    if (batchArmorState.output.length > 60000) {
        batchArmorState.output = batchArmorState.output.slice(-60000);
    }
}

function getBatchArmorStatus() {
    const tail = batchArmorState.output.slice(-300);
    const waitingForInput = batchArmorState.running && /👉|请输入|短信|验证码|手机号|激活码/.test(tail);
    const inputType = inferBatchArmorInputType();

    return {
        running: batchArmorState.running,
        output: batchArmorState.output,
        startedAt: batchArmorState.startedAt,
        finishedAt: batchArmorState.finishedAt,
        exitCode: batchArmorState.exitCode,
        error: batchArmorState.error,
        waitingForInput,
        inputType
    };
}

function inferBatchArmorInputType() {
    const tail = batchArmorState.output.slice(-500);

    if (/手机号/.test(tail)) return 'phone';
    if (/绑定手机/.test(tail) && /验证码/.test(tail)) return 'sms_code';
    if (/5位激活码|激活码/.test(tail)) return 'activation_code';
    if (/验证码/.test(tail)) return 'sms_code';

    return 'text';
}

function validateBatchArmorInput(input, inputType = inferBatchArmorInputType()) {
    const value = String(input || '').trim();

    if (!value) {
        return { success: false, msg: '请输入内容' };
    }

    if (inputType === 'phone' && !/^\+\d{8,16}$/.test(value)) {
        return { success: false, msg: '手机号格式错误，请使用带国家代码的格式，例如 +8613800000000' };
    }

    if (inputType === 'sms_code' && !/^\d{6}$/.test(value)) {
        return { success: false, msg: '短信验证码格式错误，必须是 6 位数字' };
    }

    if (inputType === 'activation_code' && !/^[A-Za-z0-9]{5}$/.test(value)) {
        return { success: false, msg: 'Steam 激活码格式错误，必须是 5 位字母或数字' };
    }

    if (/\s/.test(value) || value.length > 64) {
        return { success: false, msg: '输入内容不能包含空格且不能超过 64 个字符' };
    }

    return { success: true, value };
}

function normalizeAccountType(type) {
    const typeMap = {
        '缁胯壊': '绿色',
        '鑰佸叺': '老兵',
        '': '未分类'
    };

    return typeMap[type] || type || '未分类';
}

function readUserInfoField(data, field) {
    if (!data || typeof data !== 'object') return '';
    if (data[field]) return data[field];

    if (Array.isArray(data)) {
        for (const item of data) {
            const value = readUserInfoField(item, field);
            if (value) return value;
        }
        return '';
    }

    for (const value of Object.values(data)) {
        const found = readUserInfoField(value, field);
        if (found) return found;
    }

    return '';
}

function readFirstUserInfoField(data, fields) {
    for (const field of fields) {
        const value = readUserInfoField(data, field);
        if (value !== '') return value;
    }

    return '';
}

async function fetchPerfectUserInfo(account) {
    if (!account.pwasteamid || !account.wm_access_token) {
        throw new Error('missing pwasteamid or wm_access_token');
    }

    const body = new URLSearchParams();
    body.set('access_token', account.wm_access_token);
    body.set('cookie', WM_COOKIE);

    const response = await fetch('https://pwaweblogin.wmpvp.com/user-info', {
        method: 'POST',
        headers: {
            pwasteamid: account.pwasteamid,
            Cookie: WM_COOKIE,
            'Content-Type': 'application/x-www-form-urlencoded'
        },
        body
    });

    const text = await response.text();
    let data;
    try {
        data = JSON.parse(text);
    } catch (e) {
        throw new Error('invalid user-info response');
    }

    if (!response.ok || (data.code && data.code !== 0)) {
        throw new Error(data?.message || data?.msg || `user-info request failed: ${response.status}`);
    }

    const nickname = readUserInfoField(data, 'nickname');
    const uid = readUserInfoField(data, 'uid');

    if (!nickname || !uid) {
        throw new Error('user-info response missing nickname or uid');
    }

    return { nickname, uid };
}

async function fetchPerfectElo(account) {
    if (!account.pwasteamid || !account.wm_access_token) {
        throw new Error('missing pwasteamid or wm_access_token');
    }

    const url = new URL('https://pwaweblogin.wmpvp.com/user-info/season-ladder-score-list');
    url.searchParams.set('access_token', account.wm_access_token);
    url.searchParams.set('uid', account.pwasteamid);
    url.searchParams.set('ignore_season', 'S23');

    const response = await fetch(url, {
        method: 'GET',
        headers: {
            pwasteamid: account.pwasteamid,
            Cookie: WM_COOKIE
        }
    });

    const text = await response.text();
    let data;
    try {
        data = JSON.parse(text);
    } catch (e) {
        throw new Error('invalid ELO response');
    }

    if (!response.ok || (data.code && data.code !== 0)) {
        throw new Error(data?.message || data?.msg || `ELO request failed: ${response.status}`);
    }

    return data?.data?.[0]?.score ?? '';
}

async function fetchPerfectLastPlayed(account) {
    if (!account.pwasteamid || !account.wm_access_token) {
        throw new Error('missing pwasteamid or wm_access_token');
    }

    const url = new URL('https://pwaweblogin.wmpvp.com/user-info/recent-ladder-score-list');
    url.searchParams.set('access_token', account.wm_access_token);
    url.searchParams.set('uid', account.pwasteamid);
    url.searchParams.set('size', '1');

    const response = await fetch(url, {
        method: 'GET',
        headers: {
            pwasteamid: account.pwasteamid,
            Cookie: WM_COOKIE
        }
    });

    const text = await response.text();
    let data;
    try {
        data = JSON.parse(text);
    } catch (e) {
        throw new Error('invalid recent ladder response');
    }

    if (!response.ok || (data.code && data.code !== 0)) {
        throw new Error(data?.message || data?.msg || `recent ladder request failed: ${response.status}`);
    }

    return data?.data?.[0]?.date ?? '';
}

function getFiveEUuid(account) {
    return String(account.fivee_uuid || account.uuid || '').trim();
}

function getFiveELoginCredentials(account) {
    return {
        account: String(account.fivee_username || account.fivee_account || '').trim(),
        password: String(account.fivee_password || '').trim()
    };
}

async function fetchFiveELoginUuid(account) {
    const credentials = getFiveELoginCredentials(account);
    if (!credentials.account || !credentials.password) {
        throw new Error('missing fivee_username or fivee_password');
    }

    const attempts = [
        {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ account: credentials.account, password: credentials.password })
        },
        {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ account: credentials.account, password: credentials.password }).toString()
        }
    ];

    let lastError = '';
    for (const attempt of attempts) {
        const response = await fetch('https://arena.5eplay.com/api/user/login', {
            method: 'POST',
            headers: {
                Accept: 'application/json',
                Origin: 'https://arena.5eplay.com',
                Referer: 'https://arena.5eplay.com/',
                'User-Agent': 'Mozilla/5.0',
                ...attempt.headers
            },
            body: attempt.body
        });

        const text = await response.text();
        let data;
        try {
            data = JSON.parse(text);
        } catch (e) {
            lastError = 'invalid 5E login response';
            continue;
        }

        if (!response.ok || data.success === false || (data.errcode && Number(data.errcode) !== 0)) {
            lastError = data?.message || data?.msg || `5E login failed: ${response.status}`;
            continue;
        }

        const uuid = String(data?.data?.uuid || '').trim();
        if (uuid) return uuid;

        lastError = '5E login response missing uuid';
    }

    throw new Error(lastError || '5E login failed');
}

async function ensureFiveEUuid(account) {
    const existingUuid = getFiveEUuid(account);
    if (existingUuid) return existingUuid;

    const uuid = await fetchFiveELoginUuid(account);
    account.fivee_uuid = uuid;
    return uuid;
}

function formatUnixSeconds(value) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return '';

    const date = new Date(timestamp * 1000);
    const pad = (number) => String(number).padStart(2, '0');

    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

async function fetchFiveEHome(account) {
    const uuid = await ensureFiveEUuid(account);
    if (!uuid) {
        throw new Error('missing fivee_uuid');
    }

    const url = new URL('https://gate.5eplay.com/crane/http/api/data/v3/player/home');
    url.searchParams.set('uuid', uuid);

    const response = await fetch(url, {
        method: 'GET',
        headers: {
            Accept: 'application/json',
            'User-Agent': 'Mozilla/5.0'
        }
    });

    const text = await response.text();
    let data;
    try {
        data = JSON.parse(text);
    } catch (e) {
        throw new Error('invalid 5E home response');
    }

    const code = data?.code;
    const hasErrorCode = code !== undefined && code !== null && String(code) !== '0' && String(code) !== '200';
    if (!response.ok || hasErrorCode) {
        throw new Error(data?.message || data?.msg || `5E home request failed: ${response.status}`);
    }

    const root = data?.data || {};
    const username = root?.uinfo?.username || root?.uinfo?.nickname || '';
    const elo = root?.career?.elo ?? '';

    if (!username && elo === '') {
        throw new Error('5E home response missing username and elo');
    }

    return { uuid, username, elo };
}

async function fetchFiveELastPlayed(account) {
    const uuid = await ensureFiveEUuid(account);
    if (!uuid) {
        throw new Error('missing fivee_uuid');
    }

    const url = new URL('https://gate.5eplay.com/crane/http/api/data/player_match');
    url.searchParams.set('uuid', uuid);

    const response = await fetch(url, {
        method: 'GET',
        headers: {
            Accept: 'application/json',
            'User-Agent': 'Mozilla/5.0'
        }
    });

    const text = await response.text();
    let data;
    try {
        data = JSON.parse(text);
    } catch (e) {
        throw new Error('invalid 5E match response');
    }

    const code = data?.code;
    const hasErrorCode = code !== undefined && code !== null && String(code) !== '0' && String(code) !== '200';
    if (!response.ok || hasErrorCode) {
        throw new Error(data?.message || data?.msg || `5E match request failed: ${response.status}`);
    }

    const latestMatch = data?.data?.match_data?.[0];
    return formatUnixSeconds(latestMatch?.end_time);
}

const checkAuth = (req, res, next) => {
    const token = req.headers.authorization;
    if (token === MATRIX_PASSWORD) return next();
    return res.status(401).json({ success: false, msg: 'unauthorized' });
};

const checkSiteAuth = (req, res, next) => {
    const token = req.headers['x-site-token'];
    if (token && siteSessions.has(token)) return next();
    return res.status(403).json({ success: false, msg: 'site login required' });
};

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.post('/api/site-login', (req, res) => {
    const { username, password } = req.body;
    const user = getUsers().find((item) => item.username === username && item.password === password && item.enabled !== false);

    if (!user) {
        return res.json({ success: false, msg: '用户名或密码错误' });
    }

    const token = crypto.randomBytes(32).toString('hex');
    siteSessions.set(token, {
        username: user.username,
        name: user.name || user.username,
        createdAt: Date.now()
    });

    return res.json({
        success: true,
        token,
        user: {
            username: user.username,
            name: user.name || user.username
        }
    });
});

app.get('/api/site-session', checkSiteAuth, (req, res) => {
    const session = siteSessions.get(req.headers['x-site-token']);
    res.json({ success: true, user: session });
});

app.use('/api', checkSiteAuth);

app.post('/api/login', (req, res) => {
    if (req.body.password === MATRIX_PASSWORD) {
        return res.json({ success: true, token: MATRIX_PASSWORD });
    }

    return res.json({ success: false, msg: 'wrong password' });
});

app.post('/api/add-account-basic', checkAuth, (req, res) => {
    const { username, password, type } = req.body;
    const accs = getAccounts();

    if (accs.find((a) => a.username === username)) {
        return res.json({ success: false, msg: 'account already exists' });
    }

    const normalizedType = normalizeAccountType(type);
    const account = {
        username,
        password,
        type: normalizedType,
        shared_secret: '',
        unlock_key: generateFormattedKey()
    };

    if (normalizedType === '5E') {
        account.fivee_uuid = '';
    }

    accs.push(account);
    saveAccounts(accs);
    return res.json({ success: true, msg: 'account added' });
});

app.post('/api/bind-secret', checkAuth, (req, res) => {
    const { username, shared_secret } = req.body;
    const accs = getAccounts();
    const index = accs.findIndex((a) => a.username === username);

    if (index === -1) {
        return res.json({ success: false, msg: 'account not found' });
    }

    accs[index].shared_secret = shared_secret;
    saveAccounts(accs);
    return res.json({ success: true });
});

app.get('/api/accounts', (req, res) => {
    res.json(getAccounts().map((a) => ({
        username: a.username,
        password: a.password,
        fivee_username: a.fivee_username,
        fivee_account: a.fivee_account,
        fivee_password: a.fivee_password,
        fivee_uuid: a.fivee_uuid || a.uuid,
        type: normalizeAccountType(a.type),
        rank: a.rank,
        perfect_name: a.perfect_name,
        elo: a.elo,
        last_played: a.last_played,
        fivee_name: a.fivee_name,
        fivee_elo: a.fivee_elo,
        fivee_last_played: a.fivee_last_played,
        hasToken: !!a.shared_secret
    })));
});

app.get('/api/admin-data', checkAuth, (req, res) => {
    res.json(getAccounts().map((a) => ({
        username: a.username,
        password: a.password,
        type: normalizeAccountType(a.type),
        currentKey: generateTimeBasedKey(a.password)
    })));
});

app.post('/api/delete-account', checkAuth, (req, res) => {
    const accs = getAccounts().filter((a) => a.username !== req.body.username);
    saveAccounts(accs);
    res.json({ success: true });
});

app.post('/api/update-account-type', checkAuth, (req, res) => {
    const { username, type } = req.body;
    const normalizedType = normalizeAccountType(type);
    const allowedTypes = ['绿色', '老兵', '新手', '5E', '未分类'];

    if (!allowedTypes.includes(normalizedType)) {
        return res.json({ success: false, msg: 'invalid account type' });
    }

    const accs = getAccounts();
    const index = accs.findIndex((a) => a.username === username);

    if (index === -1) {
        return res.json({ success: false, msg: 'account not found' });
    }

    accs[index].type = normalizedType;
    saveAccounts(accs);
    res.json({ success: true, type: normalizedType });
});

app.post('/api/save-raw', checkAuth, (req, res) => {
    try {
        const validation = validateForgeRawText(req.body.rawText);
        if (!validation.success) {
            return res.json(validation);
        }

        fs.writeFileSync(RAW_PATH, validation.normalizedText, 'utf8');
        res.json({ success: true, count: validation.count });
    } catch (e) {
        res.json({ success: false, msg: 'failed to write raw data' });
    }
});

app.post('/api/run-batch-armor', checkAuth, (req, res) => {
    if (batchArmorState.running) {
        return res.json({ success: false, msg: 'batch armor is already running' });
    }

    if (!fs.existsSync(RAW_PATH)) {
        return res.json({ success: false, msg: 'raw.txt not found' });
    }

    const rawValidation = validateForgeRawText(fs.readFileSync(RAW_PATH, 'utf8'));
    if (!rawValidation.success) {
        return res.json(rawValidation);
    }

    batchArmorState.output = '';
    batchArmorState.error = '';
    batchArmorState.exitCode = null;
    batchArmorState.startedAt = Date.now();
    batchArmorState.finishedAt = null;
    batchArmorState.running = true;

    appendBatchArmorOutput(`> starting ${path.basename(BATCH_ARMOR_PATH)}...\n`);

    const child = spawn(process.execPath, [BATCH_ARMOR_PATH], {
        cwd: path.join(__dirname, '..'),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
    });

    batchArmorState.child = child;

    child.stdout.on('data', (chunk) => appendBatchArmorOutput(chunk.toString('utf8')));
    child.stderr.on('data', (chunk) => appendBatchArmorOutput(chunk.toString('utf8')));
    child.on('error', (err) => {
        batchArmorState.error = err.message;
        appendBatchArmorOutput(`\n> process error: ${err.message}\n`);
    });
    child.on('close', (code) => {
        batchArmorState.running = false;
        batchArmorState.child = null;
        batchArmorState.exitCode = code;
        batchArmorState.finishedAt = Date.now();
        appendBatchArmorOutput(`\n> batch armor finished with exit code ${code}\n`);
    });

    return res.json({ success: true, status: getBatchArmorStatus() });
});

app.get('/api/batch-armor-status', checkAuth, (req, res) => {
    res.json({ success: true, status: getBatchArmorStatus() });
});

app.post('/api/batch-armor-input', checkAuth, (req, res) => {
    if (!batchArmorState.running || !batchArmorState.child) {
        return res.json({ success: false, msg: 'batch armor is not running' });
    }

    const validation = validateBatchArmorInput(req.body.input);
    if (!validation.success) {
        return res.json(validation);
    }

    batchArmorState.child.stdin.write(`${validation.value}\n`);
    appendBatchArmorOutput('\n> [web input submitted]\n');
    res.json({ success: true });
});

app.post('/api/stop-batch-armor', checkAuth, (req, res) => {
    if (!batchArmorState.running || !batchArmorState.child) {
        return res.json({ success: false, msg: 'batch armor is not running' });
    }

    batchArmorState.child.kill();
    appendBatchArmorOutput('\n> stop requested from web\n');
    res.json({ success: true });
});

app.post('/api/unlock', (req, res) => {
    const { username } = req.body;
    const acc = getAccounts().find((a) => a.username === username);

    if (!acc) {
        return res.json({ success: false, msg: 'account not found' });
    }

    if (!acc.shared_secret) {
        return res.json({ success: false, msg: 'account has no shared secret' });
    }

    try {
        const now = Math.floor(Date.now() / 1000);
        const expiresIn = 30 - (now % 30);
        return res.json({
            success: true,
            code: SteamTotp.generateAuthCode(acc.shared_secret),
            expiresIn,
            window: Math.floor(now / 30),
            generatedAt: now
        });
    } catch (e) {
        return res.json({ success: false, msg: 'invalid shared secret' });
    }
});

app.post('/api/test-account', async (req, res) => {
    const { username } = req.body;
    const accounts = getAccounts();
    const index = accounts.findIndex((a) => a.username === username);

    if (index === -1) {
        return res.json({ success: false, msg: 'account not found' });
    }

    try {
        if (normalizeAccountType(accounts[index].type) === '5E') {
            const fiveeInfo = await fetchFiveEHome(accounts[index]);
            accounts[index].fivee_uuid = fiveeInfo.uuid;
            accounts[index].fivee_name = fiveeInfo.username;
            accounts[index].fivee_elo = fiveeInfo.elo;
            accounts[index].fivee_last_played = await fetchFiveELastPlayed(accounts[index]);
            accounts[index].rank = 'synced';
            saveAccounts(accounts);
            return res.json({
                success: true,
                nickname: fiveeInfo.username,
                uuid: fiveeInfo.uuid,
                elo: fiveeInfo.elo,
                last_played: accounts[index].fivee_last_played
            });
        }

        const userInfo = await fetchPerfectUserInfo(accounts[index]);
        accounts[index].perfect_name = userInfo.nickname;
        accounts[index].pwasteamid = userInfo.uid;
        accounts[index].elo = await fetchPerfectElo(accounts[index]);
        accounts[index].last_played = await fetchPerfectLastPlayed(accounts[index]);
        accounts[index].rank = 'synced';
        saveAccounts(accounts);
        return res.json({
            success: true,
            nickname: userInfo.nickname,
            uid: userInfo.uid,
            elo: accounts[index].elo,
            last_played: accounts[index].last_played
        });
    } catch (e) {
        return res.json({ success: false, msg: e.message });
    }
});

app.listen(port, () => {
    console.log(`MATRIX server started on port ${port}`);
});
