/**
 * 网络请求 + 图片上传 + 离线同步引擎
 * 依赖：config.js（API_BASE）、cordova-plugin-file（图片读取）
 */

// ==================== 基础工具 ====================
function uuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        var r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
}

function currentUser() {
    try { return JSON.parse(localStorage.getItem('currentUser') || 'null'); } catch (e) { return null; }
}

function saveSession(token, user) {
    localStorage.setItem('token', token);
    localStorage.setItem('currentUser', JSON.stringify(user));
}

function isOnline() {
    // 优先用 Network 插件，否则用浏览器 onLine
    if (navigator.connection && navigator.connection.type && typeof Connection !== 'undefined') {
        return navigator.connection.type !== Connection.NONE;
    }
    return navigator.onLine !== false;
}

// ==================== 服务器可达性探测 ====================
// 注意：WiFi 连着不代表后端在跑，必须实际请求 /api/health 才能判断
var serverReachable = false;
var _lastProbe = 0;
var _probing = null;

function probeServer(force) {
    if (!isOnline()) {
        serverReachable = false;
        return Promise.resolve(false);
    }
    var t = Date.now();
    if (!force && (t - _lastProbe) < 6000) return Promise.resolve(serverReachable);
    if (_probing) return _probing;

    _lastProbe = t;
    _probing = new Promise(function (resolve) {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', API_BASE + '/api/health', true);
        xhr.timeout = 3000;
        xhr.onload = function () {
            serverReachable = xhr.status >= 200 && xhr.status < 500;
            resolve(serverReachable);
        };
        xhr.onerror = function () { serverReachable = false; resolve(false); };
        xhr.ontimeout = function () { serverReachable = false; resolve(false); };
        try { xhr.send(); } catch (e) { serverReachable = false; resolve(false); }
    }).then(function (r) { _probing = null; return r; },
        function () { _probing = null; return false; });

    return _probing;
}

// ==================== 统一请求（XHR，兼容性好） ====================
function apiRequest(path, method, body) {
    return new Promise(function (resolve, reject) {
        var xhr = new XMLHttpRequest();
        xhr.open(method || 'GET', API_BASE + path, true);
        xhr.timeout = 15000;
        xhr.setRequestHeader('Content-Type', 'application/json');
        var token = localStorage.getItem('token');
        if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token);

        xhr.onload = function () {
            var data = null;
            try { data = JSON.parse(xhr.responseText); } catch (e) { }
            if (!data) return reject(new Error('服务器返回异常(' + xhr.status + ')'));
            if (data.ok) return resolve(data);
            var err = new Error(data.error || '请求失败');
            err.status = xhr.status;
            reject(err);
        };
        xhr.onerror = function () { serverReachable = false; reject(new Error('无法连接服务器（' + API_BASE + '）')); };
        xhr.ontimeout = function () { serverReachable = false; reject(new Error('连接服务器超时')); };

        xhr.send(body ? JSON.stringify(body) : null);
    });
}

// ==================== 图片：读取本地文件并上传 ====================
// 接受 file:// / content:// / data: URI，返回服务器图片 URL
function uploadLocalImage(uri) {
    return new Promise(function (resolve, reject) {
        if (!uri) return reject(new Error('无图片'));
        if (uri.indexOf('http') === 0) return resolve(uri); // 已经是云端地址

        readImageBlob(uri, function (blob) {
            var fd = new FormData();
            fd.append('file', blob, 'photo.jpg');

            var xhr = new XMLHttpRequest();
            xhr.open('POST', API_BASE + '/api/upload', true);
            xhr.timeout = 30000;
            var token = localStorage.getItem('token');
            if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token);
            xhr.onload = function () {
                try {
                    var data = JSON.parse(xhr.responseText);
                    if (data.ok) resolve(data.url);
                    else reject(new Error(data.error || '上传失败'));
                } catch (e) { reject(new Error('上传响应异常')); }
            };
            xhr.onerror = function () { reject(new Error('图片上传失败：网络不可用')); };
            xhr.ontimeout = function () { reject(new Error('图片上传超时')); };
            xhr.send(fd);
        }, reject);
    });
}

function readImageBlob(uri, success, fail) {
    // data: URI 直接转 Blob
    if (uri.indexOf('data:') === 0) {
        try {
            var parts = uri.split(',');
            var mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
            var bin = atob(parts[1]);
            var arr = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            return success(new Blob([arr], { type: mime }));
        } catch (e) { return fail(e); }
    }

    if (!window.resolveLocalFileSystemURL) return fail(new Error('缺少 cordova-plugin-file'));

    window.resolveLocalFileSystemURL(uri, function (entry) {
        entry.file(function (file) {
            var reader = new FileReader();
            reader.onloadend = function () {
                success(new Blob([reader.result], { type: file.type || 'image/jpeg' }));
            };
            reader.onerror = function () { fail(new Error('读取图片失败')); };
            reader.readAsArrayBuffer(file);
        }, function () { fail(new Error('图片文件不存在')); });
    }, function () { fail(new Error('图片路径无法解析')); });
}

// 把拍照得到的临时文件复制到应用持久目录，防止系统清理后同步失败
function persistImage(uri, callback) {
    if (!uri || uri.indexOf('http') === 0 || uri.indexOf('data:') === 0) return callback(uri);
    if (!window.resolveLocalFileSystemURL || !window.cordova || !cordova.file) return callback(uri);

    var name = 'img_' + Date.now() + '_' + Math.floor(Math.random() * 10000) + '.jpg';
    window.resolveLocalFileSystemURL(cordova.file.dataDirectory, function (dir) {
        window.resolveLocalFileSystemURL(uri, function (entry) {
            entry.copyTo(dir, name, function (newEntry) {
                callback(newEntry.nativeURL);
            }, function () { callback(uri); });
        }, function () { callback(uri); });
    }, function () { callback(uri); });
}

// ==================== 离线同步引擎 ====================
var _syncing = false;
var _syncQueued = false;
var syncListener = null; // 同步完成后的 UI 刷新回调（index.js 里赋值）

// 本地写入后调用：入队 + 立即尝试同步
function enqueueOp(entity, action, data, localImageUri) {
    var op = {
        op_id: uuid(),
        entity: entity,
        action: action,
        data: data,
        local_image: localImageUri || null,
        created_at: Date.now()
    };
    db.executeSql(
        'INSERT INTO outbox (op_id, entity, action, data, local_image, created_at) VALUES (?,?,?,?,?,?)',
        [op.op_id, op.entity, op.action, JSON.stringify(op.data), op.local_image, op.created_at],
        function () { updateSyncStatus(); syncNow(); },
        function (err) { console.error('操作入队失败', err); }
    );
}

function syncNow() {
    if (_syncing) { _syncQueued = true; return Promise.resolve({ ok: false, busy: true, error: '同步正在进行中' }); }
    if (!localStorage.getItem('token')) return Promise.resolve({ ok: false, error: '未登录' });
    _syncing = true;
    updateSyncStatus();

    return probeServer(true).then(function (reachable) {
        if (!reachable) {
            throw new Error('服务器未连接，请确认电脑已运行 node server.js，且手机与电脑在同一 WiFi');
        }
        return pushAllOps().then(pullChanges);
    }).then(function () {
        _syncing = false;
        updateSyncStatus();
        if (_syncQueued) { _syncQueued = false; setTimeout(syncNow, 800); }
        return { ok: true };
    }, function (e) {
        _syncing = false;
        updateSyncStatus();
        if (_syncQueued) { _syncQueued = false; setTimeout(syncNow, 3000); }
        return { ok: false, error: (e && e.message) || '同步失败' };
    });
}

// 顺序处理 outbox（保证「先发动态、再发评论/点赞」的依赖顺序）
function pushAllOps() {
    return new Promise(function (resolve, reject) {
        db.executeSql('SELECT * FROM outbox ORDER BY created_at ASC', [], function (res) {
            var ops = [];
            for (var i = 0; i < res.rows.length; i++) {
                var r = res.rows.item(i);
                ops.push({ op_id: r.op_id, entity: r.entity, action: r.action, data: JSON.parse(r.data || '{}'), local_image: r.local_image });
            }

            var idx = 0;
            function next() {
                if (idx >= ops.length) return resolve();
                var op = ops[idx];

                var doPush = function (imageUrl) {
                    if (imageUrl) {
                        op.data.image = imageUrl;
                        if (op.entity === 'profile') op.data.avatar = imageUrl;
                    }
                    apiRequest('/api/sync/push', 'POST', { ops: [op] })
                        .then(function (r) {
                            var result = (r.results && r.results[0]) || { ok: true };
                            // 成功或业务失败都移除该操作（业务失败重试无意义）
                            db.executeSql('DELETE FROM outbox WHERE op_id = ?', [op.op_id], function () {
                                if (result.ok) markOpSynced(op);
                                idx++;
                                next();
                            }, function () { idx++; next(); });
                        })
                        .catch(function (err) {
                            // 网络错误：保留队列，停止本轮同步
                            reject(err);
                        });
                };

                if (op.local_image) {
                    uploadLocalImage(op.local_image)
                        .then(doPush)
                        .catch(function (err) { reject(err); });
                } else {
                    doPush(null);
                }
            }
            next();
        }, function (err) { reject(err); });
    });
}

// 操作同步成功后，把本地对应记录标记为 synced
function markOpSynced(op) {
    var table = null;
    if (op.entity === 'post') table = 'posts';
    else if (op.entity === 'comment') table = 'comments';
    if (!table || !op.data.id) return;
    db.executeSql('UPDATE ' + table + ' SET synced = 1 WHERE id = ?', [op.data.id]);
}

// 增量拉取云端数据，写入本地缓存
function pullChanges() {
    var since = parseInt(localStorage.getItem('lastPull') || '0', 10);
    return apiRequest('/api/sync/pull?since=' + since, 'GET').then(function (r) {
        return new Promise(function (resolve) {
            var stmts = [];

            (r.posts || []).forEach(function (p) {
                if (p.deleted) {
                    stmts.push(['DELETE FROM posts WHERE id = ?', [p.id]]);
                    stmts.push(['DELETE FROM comments WHERE post_id = ?', [p.id]]);
                } else {
                    stmts.push([`INSERT OR REPLACE INTO posts
                        (id, user_id, author_name, author_avatar, content, image, location,
                         like_count, comment_count, is_liked, created_at, updated_at, deleted, synced)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,1)`,
                        [p.id, p.user_id, p.nickname || p.username || '匿名', p.author_avatar || null,
                         p.content || '', p.image || null, p.location || null,
                         p.like_count || 0, p.comment_count || 0, p.is_liked ? 1 : 0,
                         p.created_at, p.updated_at]]);
                }
            });

            (r.comments || []).forEach(function (c) {
                if (c.deleted) {
                    stmts.push(['DELETE FROM comments WHERE id = ?', [c.id]]);
                } else {
                    stmts.push([`INSERT OR REPLACE INTO comments
                        (id, post_id, user_id, author_name, content, created_at, updated_at, deleted, synced)
                        VALUES (?,?,?,?,?,?,?,0,1)`,
                        [c.id, c.post_id, c.user_id, c.nickname || c.username || '匿名',
                         c.content || '', c.created_at, c.updated_at]]);
                }
            });

            (r.cats || []).forEach(function (c) {
                if (c.deleted) {
                    stmts.push(['DELETE FROM cats WHERE id = ?', [c.id]]);
                } else {
                    stmts.push([`INSERT OR REPLACE INTO cats
                        (id, name, location, personality, image, checkin_count,
                         created_at, updated_at, deleted, synced)
                        VALUES (?,?,?,?,?,?,?,?,0,1)`,
                        [c.id, c.name, c.location || null, c.personality || null,
                         c.image || null, c.checkin_count || 0,
                         c.created_at, c.updated_at]]);
                }
            });

            if (r.user) {
                var u = currentUser();
                if (u && u.id === r.user.id) {
                    saveSession(localStorage.getItem('token'), r.user);
                }
            }

            var run = function () {
                localStorage.setItem('lastPull', String(r.server_time));
                if (syncListener) syncListener();
                resolve();
            };

            if (!stmts.length) return run();
            db.sqlBatch(stmts, run, function (err) {
                console.error('拉取数据写入本地失败', err);
                run();
            });
        });
    });
}

// 同步状态提示（个人中心顶部的小字）
function renderSyncStatus(pending) {
    var el = document.getElementById('syncStatus');
    if (!el) return;

    var text, color;
    if (_syncing) {
        text = '同步中';
        color = '#4facfe';
    } else if (!isOnline()) {
        text = '本地离线';
        color = '#faad14';
    } else if (!serverReachable) {
        text = '服务器未连接';
        color = '#ff4d4f';
    } else {
        text = pending > 0 ? '待同步' : '已连接';
        color = pending > 0 ? '#faad14' : '#52c41a';
    }

    if (pending > 0) {
        el.innerText = text + ' · ' + pending + ' 条待上传';
        if (color === '#52c41a') color = '#faad14';
    } else {
        el.innerText = text + ' · 无待上传';
    }
    el.style.color = color;
}

function updateSyncStatus() {
    var el = document.getElementById('syncStatus');
    if (!el) return;
    db.executeSql('SELECT COUNT(*) AS n FROM outbox', [], function (res) {
        var n = res.rows.item(0).n;
        renderSyncStatus(n);
        probeServer(false).then(function () { renderSyncStatus(n); });
    }, function () { });
}

// 登录成功后：清空旧账号缓存并做全量同步
function startFreshSync() {
    localStorage.setItem('lastPull', '0');
    db.sqlBatch(['DELETE FROM posts', 'DELETE FROM comments', 'DELETE FROM cats', 'DELETE FROM outbox'],
        function () { syncNow(); },
        function () { syncNow(); });
}
