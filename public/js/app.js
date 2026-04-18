        let siteToken = localStorage.getItem('site_token');
        if (!siteToken) window.location.replace('/login.html');

        let token = localStorage.getItem('matrix_token');
        let currentMainTab = 'perfect';
        let currentFilter = '绿色'; 
        let currentSortMode = localStorage.getItem('dashboard_sort') || 'default';
        let allAccountsCache = [];
        let allStatusesCache = {};
        let tokenCountdownTimers = {};
        let forgePollTimer = null;

        async function apiCall(endpoint, method = 'GET', body = null) {
            const options = { method, headers: { 'Authorization': token || '', 'X-Site-Token': siteToken || '', 'Content-Type': 'application/json' } };
            if (body) options.body = JSON.stringify(body);
            const res = await fetch(endpoint, options);
            if (res.status === 403) { localStorage.removeItem('site_token'); window.location.replace('/login.html'); throw new Error("请先登录"); }
            if (res.status === 401) { localStorage.removeItem('matrix_token'); token = null; throw new Error("未授权"); }
            return res.json();
        }

        function checkAdminState() {
            const adminLink = document.getElementById('admin-entrance');
            const addAccountBtn = document.getElementById('add-account-btn');
            const siteLogoutBtn = document.getElementById('site-logout-btn');
            const manageTab = document.getElementById('tab-btn-manage');
            const accessTab = document.getElementById('tab-btn-access');
            if (token) {
                if (addAccountBtn) addAccountBtn.style.display = "inline-block";
                siteLogoutBtn.style.display = "none";
                adminLink.innerText = "退出管理员";
                adminLink.style.background = "var(--danger)";
                adminLink.style.color = "#fff";
                manageTab.style.display = "inline-block";
                accessTab.style.display = "inline-block";
                loadManage();
            } else {
                if (addAccountBtn) addAccountBtn.style.display = "none";
                siteLogoutBtn.style.display = "inline-block";
                adminLink.innerText = "管理员登录";
                adminLink.style.background = "var(--accent)";
                adminLink.style.color = "#fff";
                manageTab.style.display = "none";
                accessTab.style.display = "none";
                switchTab('dash');
            }
        }

        function triggerAdminLogin() {
            if (token) { localStorage.removeItem('matrix_token'); token = null; checkAdminState(); } 
            else { document.getElementById('login-modal').style.display = 'flex'; }
        }

        function logoutSite() {
            if (token) {
                alert("请先退出管理员登录");
                return;
            }

            localStorage.removeItem('site_token');
            window.location.replace('/login.html');
        }

        async function performLogin() {
            const pass = document.getElementById('auth-pass').value;
            try {
                const res = await fetch('/api/login', { method: 'POST', headers: { 'X-Site-Token': siteToken || '', 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pass }) });
                const data = await res.json();
                if (data.success) { token = data.token; localStorage.setItem('matrix_token', token); closeModals(); checkAdminState(); } 
                else alert(data.msg);
            } catch (e) { alert("网络错误"); }
        }

        function switchTab(tab) {
            const isDashboardTab = tab === 'dash' || tab === 'fivee';
            if (tab === 'dash') {
                currentMainTab = 'perfect';
                if (!['绿色', '老兵', '新手'].includes(currentFilter)) currentFilter = '绿色';
            }
            if (tab === 'fivee') {
                currentMainTab = '5E';
                currentFilter = '5E';
            }

            document.getElementById('view-dash').style.display = isDashboardTab ? 'block' : 'none';
            document.getElementById('view-manage').style.display = tab === 'manage' ? 'block' : 'none';
            document.getElementById('view-access').style.display = tab === 'access' ? 'block' : 'none';
            document.getElementById('tab-btn-dash').className = tab === 'dash' ? 'nav-tab active' : 'nav-tab';
            document.getElementById('tab-btn-5e').className = tab === 'fivee' ? 'nav-tab active' : 'nav-tab';
            if(token) document.getElementById('tab-btn-manage').className = tab === 'manage' ? 'nav-tab active' : 'nav-tab';
            if(token) document.getElementById('tab-btn-access').className = tab === 'access' ? 'nav-tab active' : 'nav-tab';
            syncFilterButtons();
            renderDashboard();
        }

        function setFilter(type) {
            currentFilter = type;
            syncFilterButtons();
            renderDashboard();
        }

        function setSortMode(mode) {
            currentSortMode = mode || 'default';
            localStorage.setItem('dashboard_sort', currentSortMode);
            syncSortSelect();
            renderDashboard();
        }

        function syncFilterButtons() {
            const filterGroup = document.querySelector('.filter-group');
            const dashboardControls = document.querySelector('.dashboard-controls');
            if (!filterGroup) return;

            const isPerfectTab = currentMainTab === 'perfect';
            filterGroup.style.display = isPerfectTab ? 'flex' : 'none';
            if (dashboardControls) dashboardControls.classList.toggle('sort-right-only', !isPerfectTab);
            document.querySelectorAll('.filter-btn').forEach(btn => btn.classList.remove('active'));
            const activeFilter = document.getElementById('filter-' + currentFilter);
            if (activeFilter) activeFilter.classList.add('active');
        }

        function syncSortSelect() {
            const sortSelect = document.getElementById('dashboard-sort');
            if (sortSelect) sortSelect.value = currentSortMode;
        }

        async function loadDashboard() {
            try {
                const res = await fetch('/api/accounts', { headers: { 'X-Site-Token': siteToken || '' } });
                if (res.status === 403) { localStorage.removeItem('site_token'); window.location.replace('/login.html'); return; }
                allAccountsCache = await res.json();
                renderDashboard();
            } catch(e) {}
        }

        function renderDashboard() {
            if(!Array.isArray(allAccountsCache)) return;
            const listContainer = document.getElementById('account-list');
            let html = '';
            const filteredAccounts = allAccountsCache.filter(acc => {
                const type = acc.type || '未分类';
                if (currentMainTab === '5E') return type === '5E';
                return type === currentFilter;
            }).sort(compareDashboardAccounts);

            if (filteredAccounts.length === 0) {
                listContainer.innerHTML = `<div style="text-align:center; color:#64748b; padding: 40px; background:var(--panel); border-radius:10px; border:1px solid #1e293b;">该平台下暂未接入账号</div>`;
                return;
            }

            filteredAccounts.forEach(acc => {
                const isFiveE = acc.type === '5E';
                const platformTag = isFiveE ? '5E 对战平台' : (acc.type === '绿色' ? '完美世界 (绿色)' : (acc.type === '新手' ? '完美世界 (新手)' : (acc.type === '老兵' ? '完美世界 (老兵)' : '未分类')));
                const infoTitle = isFiveE ? '5E 用户信息' : '完美用户信息';
                const hasPerfectInfo = !isFiveE && acc.rank === 'synced';
                const hasFiveEInfo = isFiveE && !!(acc.fivee_name || acc.fivee_elo || acc.fivee_last_played);
                let rankDisplay = `⚡ ${platformTag} · 数据待同步`;
                if (hasPerfectInfo) rankDisplay = `🏅 完美用户信息`;
                else if (hasFiveEInfo) rankDisplay = `🏅 5E 用户信息`;
                else if (!isFiveE && acc.rank) rankDisplay = `🏅 ${acc.rank}`;
                const accountName = isFiveE ? (acc.fivee_name || '无') : (acc.perfect_name || '无');
                const accountElo = isFiveE ? (acc.fivee_elo || '无') : (acc.elo || '无');
                const lastPlayed = formatLastPlayed(isFiveE ? acc.fivee_last_played : acc.last_played);
                const fiveeLoginName = acc.fivee_username || acc.fivee_account || (isFiveE ? acc.username : '');
                const fiveeLoginPassword = acc.fivee_password || (isFiveE ? acc.password : '');
                const fiveeCredentials = isFiveE ? `
                            <div class="fivee-credentials">
                                <div class="info-row">
                                    <span class="info-label">5E账号</span>
                                    <span class="info-value">${fiveeLoginName || '未录入'}</span>
                                    <button class="copy-btn" onclick="copyText('${fiveeLoginName || ''}', this)">复制</button>
                                </div>
                                <div class="info-row">
                                    <span class="info-label">5E密码</span>
                                    <span class="info-value mono hover-secret">${fiveeLoginPassword || '未录入'}</span>
                                    <button class="copy-btn" onclick="copyText('${fiveeLoginPassword || ''}', this)">复制</button>
                                </div>
                            </div>` : '';
                const dataButtonText = isFiveE ? '🔄 获取 5E 数据' : '🔄 获取完美数据';
                const tokenButton = acc.hasToken
                    ? `<button id="btn-${acc.username}" class="btn" onclick="unlock('${acc.username}')">获取 Steam 令牌</button>`
                    : `<button class="btn btn-disabled" disabled>未接入 Steam 令牌</button>`;

                html += `
                <div class="card">
                    <div class="card-header">
                        <div class="card-header-left">
                            <div class="card-actions">
                                <span class="rank-tag">${rankDisplay}</span>
                                <button class="data-chip" onclick="testAccount(event, '${acc.username}')">${dataButtonText}</button>
                            </div>
                        </div>
                        <span class="status-badge status-online">✅ 监控中</span>
                    </div>
                    <div class="info-group">
                        <div class="account-info ${isFiveE ? 'account-info-fivee' : ''}">
                            <div class="account-credentials">
                                <div class="info-row">
                                    <span class="info-label">账号</span>
                                    <span class="info-value">${acc.username}</span>
                                    <button class="copy-btn" onclick="copyText('${acc.username}', this)">复制</button>
                                </div>
                                <div class="info-row">
                                    <span class="info-label">密码</span>
                                    <span class="info-value mono hover-secret">${acc.password || '未录入'}</span>
                                    <button class="copy-btn" onclick="copyText('${acc.password || ''}', this)">复制</button>
                                </div>
                            </div>
                            ${fiveeCredentials}
                            <div class="perfect-info">
                                <div class="perfect-info-title">${infoTitle}</div>
                                <div class="perfect-info-grid">
                                    <div>
                                        <div class="perfect-info-label">用户名称</div>
                                        <div class="perfect-info-value">${accountName}</div>
                                    </div>
                                    <div>
                                        <div class="perfect-info-label">ELO</div>
                                        <div class="perfect-info-value">${accountElo}</div>
                                    </div>
                                    <div>
                                        <div class="perfect-info-label">最后一次游玩</div>
                                        <div class="perfect-info-value">${lastPlayed}</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="token-zone">
                        <div id="code-${acc.username}" class="token-text"></div>
                        <div id="actions-${acc.username}" style="display: flex; gap: 10px;">
                            ${tokenButton}
                        </div>
                    </div>
                </div>`;
            });
            listContainer.innerHTML = html;
        }

        function copyText(text, btnElement) {
            if (!text) return;
            const textArea = document.createElement("textarea");
            textArea.value = text;
            document.body.appendChild(textArea);
            textArea.select();
            try {
                document.execCommand('copy');
                const originalText = btnElement.innerText;
                btnElement.innerText = '已复制!'; btnElement.style.color = 'var(--success)'; btnElement.style.borderColor = 'var(--success)';
                setTimeout(() => { btnElement.innerText = originalText; btnElement.style.color = ''; btnElement.style.borderColor = ''; }, 2000);
            } catch (err) {}
            document.body.removeChild(textArea);
        }

        function formatLastPlayed(value) {
            if (!value) return '无';
            const text = String(value).trim();
            const match = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
            return match ? `${match[1]} ${match[2]}` : text;
        }

        function getAccountElo(acc) {
            const value = acc.type === '5E' ? acc.fivee_elo : acc.elo;
            const numberValue = Number(value);
            return Number.isFinite(numberValue) ? numberValue : -1;
        }

        function getLastPlayedTime(acc) {
            const value = acc.type === '5E' ? acc.fivee_last_played : acc.last_played;
            if (!value) return Number.POSITIVE_INFINITY;

            const text = String(value).trim();
            const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?/);
            if (!match) return Number.POSITIVE_INFINITY;

            const [, year, month, day, hour, minute, second = '0', millisecond = '0'] = match;
            const time = new Date(
                Number(year),
                Number(month) - 1,
                Number(day),
                Number(hour),
                Number(minute),
                Number(second),
                Number(millisecond.padEnd(3, '0').slice(0, 3))
            ).getTime();

            return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
        }

        function compareDashboardAccounts(a, b) {
            if (currentSortMode === 'elo_desc') {
                return compareByEloDesc(a, b) || compareByLastPlayed(a, b, 'old') || compareByUsername(a, b);
            }

            if (currentSortMode === 'last_old') {
                return compareByLastPlayed(a, b, 'old') || compareByEloDesc(a, b) || compareByUsername(a, b);
            }

            if (currentSortMode === 'last_new') {
                return compareByLastPlayed(a, b, 'new') || compareByEloDesc(a, b) || compareByUsername(a, b);
            }

            if (currentSortMode === 'name_asc') {
                return compareByUsername(a, b);
            }

            const tokenDiff = Number(!!b.hasToken) - Number(!!a.hasToken);
            if (tokenDiff !== 0) return tokenDiff;

            return compareByEloDesc(a, b) || compareByLastPlayed(a, b, 'old') || compareByUsername(a, b);
        }

        function compareByEloDesc(a, b) {
            return getAccountElo(b) - getAccountElo(a);
        }

        function compareByLastPlayed(a, b, direction) {
            const aTime = getLastPlayedTime(a);
            const bTime = getLastPlayedTime(b);

            if (aTime === Number.POSITIVE_INFINITY && bTime === Number.POSITIVE_INFINITY) return 0;
            if (aTime === Number.POSITIVE_INFINITY) return 1;
            if (bTime === Number.POSITIVE_INFINITY) return -1;

            return direction === 'new' ? bTime - aTime : aTime - bTime;
        }

        function compareByUsername(a, b) {
            return String(a.username || '').localeCompare(String(b.username || ''), 'zh-Hans');
        }

        async function loadManage() {
            if(!token) return;
            try {
                const accounts = await apiCall('/api/admin-data');
                const tbody = document.getElementById('manage-tbody');
                tbody.innerHTML = accounts.map(acc => {
                    const typeClass = getTypeClass(acc.type);
                    return `<tr>
                        <td>${acc.username}</td>
                        <td class="mono">${acc.password || '未录入'}</td>
                        <td>
                            <select class="platform-select ${typeClass}" data-previous="${acc.type}" onchange="updateAccountType('${acc.username}', this)">
                                <option value="绿色" ${acc.type === '绿色' ? 'selected' : ''}>完美绿色</option>
                                <option value="新手" ${acc.type === '新手' ? 'selected' : ''}>完美新手</option>
                                <option value="老兵" ${acc.type === '老兵' ? 'selected' : ''}>完美老兵</option>
                                <option value="5E" ${acc.type === '5E' ? 'selected' : ''}>5E</option>
                                <option value="未分类" ${acc.type === '未分类' ? 'selected' : ''}>未分类</option>
                            </select>
                        </td>
                        <td class="mono">${acc.currentKey}</td>
                        <td><button class="btn btn-danger" style="padding:6px 12px; font-size:0.8em;" onclick="deleteAcc('${acc.username}')">移除</button></td>
                    </tr>`}).join('');
            } catch(e){}
        }

        function getTypeClass(type) {
            if (type === '5E') return 'platform-5e';
            if (type === '新手') return 'platform-beginner';
            if (type === '老兵') return 'platform-veteran';
            if (type === '未分类') return 'platform-uncategorized';
            return 'platform-green';
        }

        async function updateAccountType(username, selectEl) {
            const nextType = selectEl.value;
            const previousType = selectEl.dataset.previous || nextType;
            selectEl.disabled = true;

            try {
                const data = await apiCall('/api/update-account-type', 'POST', { username, type: nextType });
                if (!data.success) throw new Error(data.msg || '更新失败');

                selectEl.dataset.previous = data.type;
                selectEl.className = `platform-select ${getTypeClass(data.type)}`;
                allAccountsCache = allAccountsCache.map((acc) => acc.username === username ? { ...acc, type: data.type } : acc);
                renderDashboard();
            } catch (e) {
                alert(`❌ ${e.message || '平台归属更新失败'}`);
                selectEl.value = previousType;
                selectEl.className = `platform-select ${getTypeClass(previousType)}`;
            } finally {
                selectEl.disabled = false;
            }
        }

        async function unlock(username) {
            try {
                const response = await fetch('/api/unlock', { method: 'POST', headers: { 'X-Site-Token': siteToken || '', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: username }) });
                const data = await response.json();
                if (data.success) {
                    const codeDiv = document.getElementById('code-' + username);
                    const actionsDiv = document.getElementById('actions-' + username);
                    let remaining = Number(data.expiresIn) || 30;
                    if (tokenCountdownTimers[username]) clearInterval(tokenCountdownTimers[username]);

                    const renderToken = () => {
                        codeDiv.innerHTML = '';
                        const codeText = document.createElement('div');
                        codeText.className = 'token-code';
                        codeText.innerText = data.code;

                        const progressWrap = document.createElement('div');
                        progressWrap.className = 'token-progress-wrap';

                        const progress = document.createElement('div');
                        progress.className = 'token-progress';

                        const progressFill = document.createElement('div');
                        progressFill.className = 'token-progress-fill';

                        const timerText = document.createElement('div');
                        timerText.className = 'token-expire-text';

                        progress.appendChild(progressFill);
                        progressWrap.appendChild(progress);
                        progressWrap.appendChild(timerText);
                        codeDiv.appendChild(codeText);
                        codeDiv.appendChild(progressWrap);
                    };

                    const updateTokenProgress = () => {
                        const percent = Math.max(0, Math.min(100, (remaining / 30) * 100));
                        const progressFill = codeDiv.querySelector('.token-progress-fill');
                        const timerText = codeDiv.querySelector('.token-expire-text');
                        if (!progressFill || !timerText) return;

                        progressFill.style.width = percent + '%';
                        progressFill.style.backgroundColor = remaining <= 5 ? 'var(--danger)' : 'var(--success)';
                        timerText.innerText = remaining + ' 秒后过期';
                        timerText.style.color = remaining <= 5 ? 'var(--danger)' : '#94a3b8';
                    };

                    renderToken();
                    updateTokenProgress();
                    codeDiv.style.display = 'block'; 
                    actionsDiv.style.display = 'none'; 
                    tokenCountdownTimers[username] = setInterval(() => {
                        remaining -= 1;
                        if (remaining <= 0) {
                            clearInterval(tokenCountdownTimers[username]);
                            delete tokenCountdownTimers[username];
                            codeDiv.style.display = 'none';
                            actionsDiv.style.display = 'flex';
                            codeDiv.innerHTML = '';
                            return;
                        }
                        updateTokenProgress();
                    }, 1000);
                } else alert(`❌ ${data.msg}`);
            } catch(e) { alert("网络请求失败"); }
        }

        async function testAccount(event, username) {
            const btn = event.target;
            const originalText = btn.innerText;
            btn.innerText = "⏳ 正在同步..."; btn.disabled = true;
            try {
                const response = await fetch('/api/test-account', { method: 'POST', headers: { 'X-Site-Token': siteToken || '', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: username }) });
                const data = await response.json();
                if (data.success) {
                    btn.innerText = "✅ 同步成功"; btn.style.color = "var(--success)";
                    setTimeout(() => { btn.innerText = originalText; btn.disabled = false; btn.style.color = ""; loadDashboard(); }, 2000);
                } else { alert(`❌ 获取失败：${data.msg || '未知错误'}`); btn.innerText = originalText; btn.disabled = false; }
            } catch (e) { btn.innerText = originalText; btn.disabled = false; }
        }

        async function deleteAcc(username) {
            if(!confirm(`危险操作！确认移除 ${username} 吗？`)) return;
            await apiCall('/api/delete-account', 'POST', { username });
            loadDashboard(); loadManage();
        }

        function openAddModal() { if(!token) return alert("仅管理员可添加！"); document.getElementById('add-modal').style.display = 'flex'; }
        function closeModals() { document.getElementById('add-modal').style.display='none'; document.getElementById('login-modal').style.display='none'; document.getElementById('step1').style.display='block'; }
        
        async function submitDirectAdd() {
            const user = document.getElementById('new-user').value, pass = document.getElementById('new-pass').value, secret = document.getElementById('new-secret').value, type = document.getElementById('new-type').value;
            if(!user || !secret) return alert("账号和 Shared Secret 为必填项！");
            let res = await apiCall('/api/add-account-basic', 'POST', { username: user, password: pass, type });
            if (!res.success && res.msg !== "账号已存在于矩阵中") return alert(res.msg);
            res = await apiCall('/api/bind-secret', 'POST', { username: user, shared_secret: secret });
            if (res.success) { alert("✅ 账号与令牌直接接入成功！"); closeModals(); loadDashboard(); loadManage(); } else alert(res.msg);
        }

        function setForgeTerminal(output) {
            const term = document.getElementById('forge-terminal');
            term.style.display = 'block';
            term.textContent = output || '';
            term.scrollTop = term.scrollHeight;
        }

        function setForgeControls(running, waitingForInput, inputType = 'text') {
            const inputRow = document.getElementById('forge-input-row');
            const startBtn = document.getElementById('forge-start-btn');
            const input = document.getElementById('forge-input');

            inputRow.style.display = running ? 'flex' : 'none';
            startBtn.disabled = running;
            startBtn.innerText = running ? '⏳ 脚本运行中...' : '⚡ 注入数据并启动脚本';

            if (waitingForInput) {
                if (inputType === 'phone') input.placeholder = '请输入手机号，例如 +8613800000000';
                else if (inputType === 'sms_code') input.placeholder = '请输入 6 位短信验证码';
                else if (inputType === 'activation_code') input.placeholder = '请输入 5 位 Steam 激活码';
                else input.placeholder = '脚本正在等待输入，请填写后发送';
                input.focus();
            } else {
                input.placeholder = '脚本需要输入时，在这里填写手机号 / 短信验证码 / 激活码';
            }
        }

        function validateForgeInput(value, inputType) {
            const text = String(value || '').trim();
            if (!text) return { success: false, msg: '请输入内容' };

            if (inputType === 'phone' && !/^\+\d{8,16}$/.test(text)) {
                return { success: false, msg: '手机号格式错误，请使用带国家代码的格式，例如 +8613800000000' };
            }

            if (inputType === 'sms_code' && !/^\d{6}$/.test(text)) {
                return { success: false, msg: '短信验证码格式错误，必须是 6 位数字' };
            }

            if (inputType === 'activation_code' && !/^[A-Za-z0-9]{5}$/.test(text)) {
                return { success: false, msg: 'Steam 激活码格式错误，必须是 5 位字母或数字' };
            }

            if (/\s/.test(text) || text.length > 64) {
                return { success: false, msg: '输入内容不能包含空格且不能超过 64 个字符' };
            }

            return { success: true, value: text };
        }

        async function pollForgeStatus() {
            try {
                const data = await apiCall('/api/batch-armor-status');
                if (!data.success) return;

                setForgeTerminal(data.status.output);
                setForgeControls(data.status.running, data.status.waitingForInput, data.status.inputType || 'text');
                const input = document.getElementById('forge-input');
                if (input) input.dataset.inputType = data.status.inputType || 'text';

                if (!data.status.running) {
                    clearInterval(forgePollTimer);
                    forgePollTimer = null;
                    loadDashboard();
                    if(token && document.getElementById('view-manage').style.display === 'block') loadManage();
                }
            } catch(e) {}
        }

        function startForgePolling() {
            if (forgePollTimer) clearInterval(forgePollTimer);
            forgePollTimer = setInterval(pollForgeStatus, 1000);
            pollForgeStatus();
        }

        // 🌟 网页端注入生肉数据并自动运行批量脚本
        function validateForgeRawData(rawData) {
            const text = String(rawData || '').replace(/\r\n/g, '\n').trim();
            if (!text) return { success: false, msg: '请先粘贴需要处理的账号数据！' };

            const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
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
            }

            return { success: true, count: lines.length };
        }

        async function startWebArmor() {
            const rawData = document.getElementById('web-raw-data').value;
            const validation = validateForgeRawData(rawData);
            if (!validation.success) {
                alert(validation.msg);
                setForgeTerminal(`> 格式校验失败：${validation.msg}\n> 完美格式：Steam账号----Steam密码\n> 5E格式：Steam账号----Steam密码----5E账号----5E密码\n> 完美账号不用写后面的 5E账号/5E密码\n`);
                return;
            }

            setForgeTerminal(`> 格式校验通过，正在写入 ${validation.count} 行数据...\n`);
            setForgeControls(true, false);
            
            try {
                let res = await apiCall('/api/save-raw', 'POST', { rawText: rawData });
                if(res.success) {
                    setForgeTerminal(`> 数据写入成功 (已存入 raw.txt)\n> 正在启动批量脚本...\n`);
                    const runRes = await apiCall('/api/run-batch-armor', 'POST');
                    if (!runRes.success) {
                        setForgeTerminal(`> 启动失败: ${runRes.msg || '未知错误'}\n`);
                        setForgeControls(false, false);
                        return;
                    }
                    startForgePolling();
                } else {
                    setForgeTerminal(`> 写入失败: ${res.msg}\n`);
                    setForgeControls(false, false);
                }
            } catch(e) {
                setForgeTerminal(`> 网络通信故障，请检查中枢。\n`);
                setForgeControls(false, false);
            }
        }

        async function sendForgeInput() {
            const input = document.getElementById('forge-input');
            const validation = validateForgeInput(input.value, input.dataset.inputType || 'text');
            if (!validation.success) {
                alert(validation.msg);
                return;
            }

            input.value = '';
            try {
                const data = await apiCall('/api/batch-armor-input', 'POST', { input: validation.value });
                if (!data.success) alert(data.msg || '发送失败');
                pollForgeStatus();
            } catch(e) {
                alert('发送失败');
            }
        }

        async function stopWebArmor() {
            if (!confirm('确认停止正在运行的批量脚本吗？')) return;
            try {
                await apiCall('/api/stop-batch-armor', 'POST');
                pollForgeStatus();
            } catch(e) {
                alert('停止失败');
            }
        }

        syncSortSelect(); checkAdminState(); loadDashboard();
        setInterval(() => {
            if (Object.keys(tokenCountdownTimers).length === 0) loadDashboard();
            if(token && document.getElementById('view-manage').style.display === 'block') loadManage();
        }, 10000);
        setInterval(() => {
            const s = 30 - (Math.floor(Date.now() / 1000) % 30);
            const timerEl = document.getElementById('timer');
            if(timerEl) timerEl.innerText = s;
            if(s === 30 && token && document.getElementById('view-manage').style.display === 'block') loadManage();
        }, 1000);
