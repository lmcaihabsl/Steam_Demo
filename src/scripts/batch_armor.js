const fs = require('fs');
const path = require('path');
const { LoginSession, EAuthTokenPlatformType } = require('steam-session');
const SteamCommunity = require('steamcommunity');
const readline = require('readline').createInterface({ input: process.stdin, output: process.stdout });

const ask = (query) => new Promise(resolve => readline.question(query, resolve));
const DB_PATH = path.join(__dirname, '..', '..', 'data', 'accounts.json');
const RAW_PATH = path.join(__dirname, '..', '..', 'data', 'raw.txt');

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function readJsonFile(filePath, fallback) {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
}

function parseForgeRawText(rawText) {
    const text = String(rawText || '').replace(/\r\n/g, '\n').trim();
    if (!text) throw new Error('raw.txt 为空');

    const lines = text.split('\n').map(l => l.trim()).filter(l => l);
    const parsedAccounts = [];
    const seen = new Set();

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const parts = line.split('----');

        if (parts.length !== 2 && parts.length !== 4) {
            throw new Error(`第 ${i + 1} 行格式错误，完美用 Steam账号----Steam密码，5E 用 Steam账号----Steam密码----5E账号----5E密码`);
        }

        const username = parts[0].trim();
        const password = parts[1].trim();
        const fiveeUsername = parts.length === 4 ? parts[2].trim() : '';
        const fiveePassword = parts.length === 4 ? parts[3].trim() : '';

        if (!/^[A-Za-z0-9_]{2,64}$/.test(username)) {
            throw new Error(`第 ${i + 1} 行账号格式错误，只允许字母、数字、下划线`);
        }

        if (!password || /\s/.test(password) || password.length > 128) {
            throw new Error(`第 ${i + 1} 行密码格式错误，密码不能为空、不能包含空格且不能超过 128 个字符`);
        }

        if (parts.length === 4 && (!fiveeUsername || /\s/.test(fiveeUsername) || fiveeUsername.length > 128)) {
            throw new Error(`第 ${i + 1} 行 5E账号格式错误，不能为空、不能包含空格且不能超过 128 个字符`);
        }

        if (parts.length === 4 && (!fiveePassword || /\s/.test(fiveePassword) || fiveePassword.length > 128)) {
            throw new Error(`第 ${i + 1} 行 5E密码格式错误，不能为空、不能包含空格且不能超过 128 个字符`);
        }

        if (seen.has(username.toLowerCase())) {
            throw new Error(`第 ${i + 1} 行账号重复：${username}`);
        }

        seen.add(username.toLowerCase());
        const account = {
            username,
            password,
            type: parts.length === 4 ? "5E" : "未分类",
            shared_secret: ""
        };

        if (parts.length === 4) {
            account.fivee_username = fiveeUsername;
            account.fivee_password = fiveePassword;
            account.fivee_uuid = "";
        }

        parsedAccounts.push(account);
    }

    return parsedAccounts;
}

function applyFiveEFields(target, source) {
    if (!source.fivee_username) return false;

    target.type = "5E";
    target.fivee_username = source.fivee_username;
    target.fivee_password = source.fivee_password;
    if (!Object.prototype.hasOwnProperty.call(target, 'fivee_uuid')) {
        target.fivee_uuid = "";
    }
    return true;
}

async function runBatchArmor() {
    console.log("=========================================");
    console.log("   🛡️ MATRIX 批量装甲锻造车间已启动");
    console.log("=========================================\n");

    // 1. 读取并解析生肉账号 (raw.txt)
    if (!fs.existsSync(RAW_PATH)) {
        console.log("❌ 找不到 raw.txt！请在同目录下创建它并粘贴账号。");
        process.exit();
    }
    const rawText = fs.readFileSync(RAW_PATH, 'utf8');
    let parsedAccounts = [];
    try {
        parsedAccounts = parseForgeRawText(rawText);
    } catch (e) {
        console.log(`❌ raw.txt 校验失败：${e.message}`);
        console.log("-> 完美格式：Steam账号----Steam密码");
        console.log("-> 5E格式：Steam账号----Steam密码----5E账号----5E密码");
        console.log("-> 完美账号不用写后面的 5E账号/5E密码");
        process.exit(1);
    }
    console.log(`📦 成功解析 ${parsedAccounts.length} 个 Steam 账号准备锻造！\n`);

    // 2. 加载现有的矩阵账本
    let dbAccounts = readJsonFile(DB_PATH, []);

    // 3. 核心循环：无情推进
    for (let i = 0; i < parsedAccounts.length; i++) {
        let acc = parsedAccounts[i];
        console.log(`\n=========================================`);
        console.log(`[${i + 1}/${parsedAccounts.length}] 🚀 开始处理账号: [${acc.username}]`);

        // 检查是否已经锻造过
        let existingIndex = dbAccounts.findIndex(a => a.username === acc.username);
        if (existingIndex !== -1 && dbAccounts[existingIndex].shared_secret) {
            if (applyFiveEFields(dbAccounts[existingIndex], acc)) {
                fs.writeFileSync(DB_PATH, JSON.stringify(dbAccounts, null, 2), 'utf8');
                console.log(`-> 已补写 5E 账号密码到矩阵核心。`);
            }
            console.log(`-> ⏩ 该账号已存在于矩阵并拥有令牌，自动跳过！`);
            continue;
        }

        // 🌟 核心防御装甲：Try-Catch 异常捕获
        // 🌟 核心防御装甲：Try-Catch 异常捕获
        try {
            let session = new LoginSession(EAuthTokenPlatformType.MobileApp);
            console.log("-> 正在突破 Steam 登录防线...");
            
            await new Promise((resolve, reject) => {
                // 🌟 新增：15秒超时引爆器
                let timeoutTimer = setTimeout(() => {
                    reject(new Error("Steam 响应超时 (账号可能需要邮箱验证码，或 IP 被短暂限流)"));
                }, 15000);

                session.on('authenticated', () => {
                    clearTimeout(timeoutTimer); // 成功则拆除炸弹
                    resolve();
                });
                session.on('error', (err) => {
                    clearTimeout(timeoutTimer); // 报错也拆除炸弹
                    reject(err);
                }); 
                session.startWithCredentials({ accountName: acc.username, password: acc.password }).catch((err) => {
                    clearTimeout(timeoutTimer);
                    reject(err);
                });
            });

            console.log("-> 🔓 登录成功！获取底层控制权...");
            let webCookies = await session.getWebCookies();
            let community = new SteamCommunity();
            community.setCookies(webCookies);
            community.setMobileAppAccessToken(session.accessToken); 

            let bindRes;
            try {
                // 战术变更：不检查手机，直接强行申请令牌
                console.log("-> ⚙️ 正在直接向 Steam 申请令牌种子...");
                bindRes = await new Promise((resolve, reject) => {
                    community.enableTwoFactor((err, response) => err ? reject(err) : resolve(response));
                });
            } catch (err) {
                // 如果申请失败，99%是因为这是纯“裸奔号”，没绑手机
                console.log(`-> ⚠️ 申请受阻 (${err.message})。检测到账号未绑定手机！`);
                console.log("-> 🔄 自动切换至【前置手机绑定】流程...");
                
                let phoneNum = await ask("👉 请输入用于绑定的手机号 (带国家代码如 +86138...): ");
                await new Promise((resolve, reject) => {
                    community.addPhoneNumber(phoneNum, (err) => err ? reject(err) : resolve());
                });
                let smsCode1 = await ask("👉 短信已发送！请输入【绑定手机】的 6 位验证码: ");
                await new Promise((resolve, reject) => {
                    community.verifyPhoneNumber(smsCode1, (err) => err ? reject(err) : resolve());
                });
                console.log("-> ✅ 手机号绑定成功！");

                // 手机绑完，再次申请令牌
                console.log("-> ⚙️ 再次申请令牌种子...");
                bindRes = await new Promise((resolve, reject) => {
                    community.enableTwoFactor((err, response) => err ? reject(err) : resolve(response));
                });
            }

            console.log(`-> 🔑 成功截获令牌种子！准备终极激活...`);
            let smsCode2 = await ask("👉 请输入带有【5位激活码】的短信 (如 R3X9T): ");
            await new Promise((resolve, reject) => {
                community.finalizeTwoFactor(bindRes.shared_secret, smsCode2, (err) => err ? reject(err) : resolve());
            });

            // 如果成功，写入/更新账本
            if (existingIndex !== -1) {
                dbAccounts[existingIndex].shared_secret = bindRes.shared_secret;
                dbAccounts[existingIndex].password = acc.password; // 更新密码
                applyFiveEFields(dbAccounts[existingIndex], acc);
            } else {
                acc.shared_secret = bindRes.shared_secret;
                dbAccounts.push(acc);
            }
            
            fs.writeFileSync(DB_PATH, JSON.stringify(dbAccounts, null, 2), 'utf8');
            console.log(`🎉 锻造大成功！账号 [${acc.username}] 已存入矩阵核心！`);

        } catch (e) {
            console.log(`❌ 账号突破失败: ${e.message}`);
            console.log(`-> ⏭️ 标记为坏件，自动放弃，准备处理下一个...`);
        }

        // ⚠️ 这是你刚才不小心删掉的代码
        await sleep(3000); 
    }

    console.log(`\n=========================================`);
    console.log(`🏁 所有批处理任务执行完毕！去检查你的矩阵面板吧！`);
    process.exit();
}

runBatchArmor();
