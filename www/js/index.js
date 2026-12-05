/**
 * 云猫图鉴 App 主逻辑（local-first 版）
 * 数据流：UI ← 本地 SQLite 缓存；写操作 → 本地 + outbox 队列 → 联网自动同步到云端
 * 依赖：config.js（API_BASE）、api.js（请求 / 上传 / 同步引擎）
 */
document.addEventListener('deviceready', onDeviceReady, false);

var db = null;
var currentCatId = null;

function onDeviceReady() {
    hideSplashScreen();

    // 本地缓存库（新库名，与旧版纯本地数据库隔离）
    db = window.sqlitePlugin.openDatabase({ name: 'yuncat_cache.db', location: 'default' }, function () {
        initTables(function () {
            checkLoginStatus();
            if (currentUser()) syncNow();
        });
    }, function (err) {
        alert('数据库打开失败: ' + err.message);
    });

    bindEvents();

    applyTheme(localStorage.getItem('theme') || 'light');
    initNavigation();

    // 网络恢复 / 回到前台时自动同步
    document.addEventListener('online', function () { updateSyncStatus(); syncNow(); }, false);
    document.addEventListener('offline', updateSyncStatus, false);
    document.addEventListener('resume', function () { if (currentUser()) syncNow(); }, false);

    // 兜底轮询：后端中途启动 / WiFi 未变化时，也能自动补同步
    setInterval(function () {
        if (!currentUser()) return;
        db.executeSql('SELECT COUNT(*) AS n FROM outbox', [], function (res) {
            if (res.rows.item(0).n > 0) syncNow();
            else updateSyncStatus();
        }, function () { });
    }, 30000);

    // 同步完成后刷新界面
    syncListener = function () {
        var u = currentUser();
        if (!u) return;
        renderProfile(u);
        loadPosts();
        loadCats();
        loadMyPosts();
        updateSyncStatus();
    };
}

function bindEvents() {
    // 登录注册
    document.getElementById('btnLogin').addEventListener('click', doLogin);
    document.getElementById('btnRegister').addEventListener('click', doRegister);
    document.getElementById('btnLogout').addEventListener('click', doLogout);
    document.getElementById('btnDeleteAccount').addEventListener('click', deleteAccount);

    var regRoles = document.querySelectorAll('input[name="regRole"]');
    for (var r = 0; r < regRoles.length; r++) {
        regRoles[r].addEventListener('change', function () {
            var isAdmin = this.value === '1';
            var codeInput = document.getElementById('authAdminCode');
            codeInput.style.display = isAdmin ? 'block' : 'none';
            if (!isAdmin) codeInput.value = '';
        });
    }

    // 图鉴
    document.getElementById('btnShowAddCat').addEventListener('click', function () {
        resetCatForm();
        document.getElementById('addCatModal').style.display = 'flex';
    });
    document.getElementById('btnCancelCat').addEventListener('click', function () {
        document.getElementById('addCatModal').style.display = 'none';
        resetCatForm();
    });
    document.getElementById('btnTakeCatPhoto').addEventListener('click', takeCatPhoto);
    document.getElementById('btnSaveCat').addEventListener('click', saveNewCat);
    document.getElementById('btnEditCat').addEventListener('click', startEditCat);
    document.getElementById('btnDeleteCat').addEventListener('click', deleteCat);

    // 发布
    document.getElementById('postContent').addEventListener('input', function () {
        document.getElementById('charCount').innerText = this.value.length;
    });
    document.getElementById('btnAddPostPhoto').addEventListener('click', takePostPhoto);
    document.getElementById('btnPublishPost').addEventListener('click', publishPost);

    // 猫咪详情 / 打卡
    document.getElementById('btnCloseCatDetail').addEventListener('click', function () {
        document.getElementById('catDetailModal').style.display = 'none';
    });
    document.getElementById('btnCheckIn').addEventListener('click', doCheckIn);

    // 关于
    document.getElementById('btnAbout').addEventListener('click', function () {
        navigator.notification.alert("云猫图鉴 v2.0.0（云端版）\n开发者：余晓卿\n版权所有 © 余晓卿", null, "关于", "确定");
    });

    // 个人资料
    document.getElementById('btnEditProfile').addEventListener('click', openEditProfile);
    document.getElementById('btnChangeAvatar').addEventListener('click', changeAvatar);
    document.getElementById('btnCancelProfile').addEventListener('click', function () {
        document.getElementById('editProfileModal').style.display = 'none';
    });
    document.getElementById('btnSaveProfile').addEventListener('click', saveProfile);

    // 主题
    document.getElementById('btnThemeLight').addEventListener('click', function () { applyTheme('light'); });
    document.getElementById('btnThemeDark').addEventListener('click', function () { applyTheme('dark'); });

    // 服务器设置 / 手动同步
    document.getElementById('serverAddr').value = API_BASE;
    document.getElementById('btnSaveServer').addEventListener('click', function () {
        var v = document.getElementById('serverAddr').value.trim();
        if (!v) return alert('请输入服务器地址');
        setApiBase(v);
        alert('服务器地址已保存：' + API_BASE);
        if (currentUser()) syncNow();
    });
    document.getElementById('btnSyncNow').addEventListener('click', function () {
        var btn = this;
        if (btn.disabled) return;
        btn.disabled = true;
        btn.innerText = '同步中...';
        syncNow().then(function (r) {
            btn.disabled = false;
            btn.innerText = '立即同步';
            if (r.ok) {
                alert('同步完成，本地与云端已一致');
            } else if (r.busy) {
                alert('同步正在进行中，请稍候');
            } else {
                alert('同步失败：' + r.error);
            }
        });
    });
}

// ================= 本地缓存表结构 =================
function initTables(callback) {
    var stmts = [
        `CREATE TABLE IF NOT EXISTS posts (
            id TEXT PRIMARY KEY, user_id TEXT, author_name TEXT, author_avatar TEXT,
            content TEXT, image TEXT, local_image TEXT, location TEXT,
            like_count INTEGER DEFAULT 0, comment_count INTEGER DEFAULT 0, is_liked INTEGER DEFAULT 0,
            created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0, synced INTEGER DEFAULT 0)`,
        `CREATE TABLE IF NOT EXISTS comments (
            id TEXT PRIMARY KEY, post_id TEXT, user_id TEXT, author_name TEXT, content TEXT,
            created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0, synced INTEGER DEFAULT 0)`,
        `CREATE TABLE IF NOT EXISTS cats (
            id TEXT PRIMARY KEY, name TEXT, location TEXT, personality TEXT,
            image TEXT, local_image TEXT, checkin_count INTEGER DEFAULT 0,
            created_at INTEGER, updated_at INTEGER, deleted INTEGER DEFAULT 0, synced INTEGER DEFAULT 0)`,
        `CREATE TABLE IF NOT EXISTS outbox (
            op_id TEXT PRIMARY KEY, entity TEXT, action TEXT, data TEXT, local_image TEXT, created_at INTEGER)`
    ];
    db.sqlBatch(stmts, function () {
        console.log('本地缓存表初始化完成');
        if (callback) callback();
    }, function (err) {
        console.error('表初始化失败', err);
        if (callback) callback();
    });
}

// ================= 登录 / 注册（必须在线） =================
function doRegister() {
    var username = document.getElementById('authUsername').value.trim();
    var password = document.getElementById('authPassword').value.trim();
    if (!username || !password) return alert('账号密码不能为空');

    var roleInput = document.querySelector('input[name="regRole"]:checked');
    var role = roleInput ? parseInt(roleInput.value, 10) : 0;
    var inviteCode = document.getElementById('authAdminCode').value.trim();
    if (role === 1 && !inviteCode) return alert('注册管理员需要输入邀请码');

    apiRequest('/api/auth/register', 'POST', { username: username, password: password, role: role, inviteCode: inviteCode })
        .then(function (r) {
            saveSession(r.token, r.user);
            alert(role === 1 ? '管理员账号注册成功，已自动登录！' : '注册成功，已自动登录！');
            checkLoginStatus();
            startFreshSync();
        })
        .catch(function (err) { alert('注册失败：' + err.message); });
}

function doLogin() {
    var username = document.getElementById('authUsername').value.trim();
    var password = document.getElementById('authPassword').value.trim();
    if (!username || !password) return alert('账号密码不能为空');

    apiRequest('/api/auth/login', 'POST', { username: username, password: password })
        .then(function (r) {
            saveSession(r.token, r.user);
            alert('登录成功！');
            checkLoginStatus();
            startFreshSync();
        })
        .catch(function (err) { alert('登录失败：' + err.message); });
}

function clearLocalData(callback) {
    localStorage.removeItem('token');
    localStorage.removeItem('currentUser');
    localStorage.setItem('lastPull', '0');
    db.sqlBatch(['DELETE FROM posts', 'DELETE FROM comments', 'DELETE FROM cats', 'DELETE FROM outbox'],
        function () { if (callback) callback(); },
        function () { if (callback) callback(); });
}

function doLogout() {
    db.executeSql('SELECT COUNT(*) AS n FROM outbox', [], function (res) {
        var n = res.rows.item(0).n;
        if (n > 0 && !confirm('还有 ' + n + ' 条操作未同步，退出登录将丢弃它们，确定退出吗？')) return;
        clearLocalData(function () {
            alert('已退出登录');
            checkLoginStatus();
        });
    }, function () {
        clearLocalData(function () { checkLoginStatus(); });
    });
}

// 注销账号（必须在线）
function deleteAccount() {
    var u = currentUser();
    if (!u) return;
    if (!isOnline()) return alert('注销账号需要联网操作');
    if (!confirm('确定要注销账号「' + u.username + '」吗？云端数据也会被删除，无法恢复！')) return;
    if (!confirm('再次确认：注销后该账号将彻底删除，确定继续？')) return;

    apiRequest('/api/me', 'DELETE')
        .then(function () {
            clearLocalData(function () {
                alert('账号已注销');
                checkLoginStatus();
            });
        })
        .catch(function (err) { alert('注销失败：' + err.message); });
}

function checkLoginStatus() {
    var authPage = document.getElementById('authPage');
    var mainContent = document.getElementById('mainContent');
    var bottomNav = document.getElementById('bottomNav');
    var u = currentUser();

    if (u) {
        authPage.style.display = 'none';
        mainContent.style.display = 'block';
        bottomNav.style.display = 'flex';

        renderProfile(u);
        loadMyPosts();
        loadCats();
        loadPosts();
        updateSyncStatus();

        document.getElementById('btnShowAddCat').style.display = u.role === 1 ? 'block' : 'none';
    } else {
        authPage.style.display = 'flex';
        mainContent.style.display = 'none';
        bottomNav.style.display = 'none';
        document.getElementById('btnShowAddCat').style.display = 'none';
        document.getElementById('authUsername').value = '';
        document.getElementById('authPassword').value = '';
        resetPostForm();
    }
}

// ================= 个人资料 =================
var currentAvatarURI = "";

function renderProfile(user) {
    document.getElementById('profileUsername').innerText = user.nickname || user.username;
    document.getElementById('profileRole').innerText = user.role === 1 ? "管理员" : "普通用户";
    renderAvatar(document.getElementById('profileAvatar'), user);
}

function renderAvatar(el, user) {
    if (!el) return;
    if (user.avatar) {
        el.innerHTML = '<img style="width:100%;height:100%;object-fit:cover;border-radius:50%;" src="">';
        var img = el.querySelector('img');
        resolveImgSrc(user.avatar, function (src) { img.src = src; });
    } else {
        el.innerText = (user.username || 'U').charAt(0).toUpperCase();
    }
}

function openEditProfile() {
    var u = currentUser();
    if (!u) return;
    currentAvatarURI = u.avatar || "";
    document.getElementById('editUsername').value = u.username;
    document.getElementById('editNickname').value = u.nickname || '';
    document.getElementById('editOldPassword').value = '';
    document.getElementById('editNewPassword').value = '';
    document.getElementById('editNewPassword2').value = '';
    renderAvatar(document.getElementById('editAvatarPreview'), u);
    document.getElementById('editProfileModal').style.display = 'flex';
}

function changeAvatar() {
    pickImage(function (imageURI) {
        currentAvatarURI = imageURI;
        resolveImgSrc(imageURI, function (src) {
            var el = document.getElementById('editAvatarPreview');
            el.innerHTML = '<img style="width:100%;height:100%;object-fit:cover;border-radius:50%;" src="' + src + '">';
        });
    }, onPickImageFail, { targetWidth: 300, targetHeight: 300 });
}

function saveProfile() {
    var u = currentUser();
    if (!u) return;

    var nickname = document.getElementById('editNickname').value.trim();
    var oldPass = document.getElementById('editOldPassword').value;
    var newPass = document.getElementById('editNewPassword').value;
    var newPass2 = document.getElementById('editNewPassword2').value;
    var changePwd = !!(oldPass || newPass || newPass2);

    if (changePwd) {
        if (!newPass) return alert('请输入新密码');
        if (newPass !== newPass2) return alert('两次输入的新密码不一致');
        if (newPass.length < 3) return alert('新密码至少 3 位');
        if (!isOnline()) return alert('修改密码需要联网验证原密码');
    }

    var doSave = function () {
        var data = { nickname: nickname };
        if (changePwd) data.password = newPass;

        var avatarChanged = currentAvatarURI !== (u.avatar || '');
        var localImage = null;
        if (avatarChanged && currentAvatarURI && currentAvatarURI.indexOf('http') !== 0) {
            localImage = currentAvatarURI; // 新头像：同步时上传
        } else if (!avatarChanged) {
            data.avatar = u.avatar || null;
        }

        // 先更新本地登录态（界面立即生效），再入队同步
        var nu = Object.assign({}, u, { nickname: nickname });
        if (avatarChanged) nu.avatar = currentAvatarURI;
        saveSession(localStorage.getItem('token'), nu);

        enqueueOp('profile', 'update', data, localImage);

        // 同步刷新本地历史动态/评论里的作者信息，首页/评论区立即生效
        var displayName = nickname || nu.username;
        db.executeSql('UPDATE posts SET author_name = ?, author_avatar = ? WHERE user_id = ?',
            [displayName, nu.avatar || null, u.id],
            function () { loadPosts(); loadMyPosts(); }, function () { });
        db.executeSql('UPDATE comments SET author_name = ? WHERE user_id = ?',
            [displayName, u.id], function () { }, function () { });

        renderProfile(nu);
        document.getElementById('editProfileModal').style.display = 'none';
        alert('资料已更新' + (isOnline() ? '' : '（离线保存，联网后自动同步）'));
    };

    if (changePwd) {
        // 用登录接口验证原密码
        apiRequest('/api/auth/login', 'POST', { username: u.username, password: oldPass })
            .then(doSave)
            .catch(function () { alert('原密码不正确'); });
    } else {
        doSave();
    }
}

// ================= 主题 / 启动页 / 导航 =================
function applyTheme(mode) {
    var dark = mode === 'dark';
    document.body.classList.toggle('dark-mode', dark);
    localStorage.setItem('theme', dark ? 'dark' : 'light');
    var lightBtn = document.getElementById('btnThemeLight');
    var darkBtn = document.getElementById('btnThemeDark');
    if (lightBtn && darkBtn) {
        lightBtn.style.borderColor = dark ? '#ddd' : '#4facfe';
        darkBtn.style.borderColor = dark ? '#4facfe' : '#ddd';
    }
}

function hideSplashScreen() {
    var s = document.getElementById('splashScreen');
    if (!s) return;
    setTimeout(function () {
        s.classList.add('hide');
        setTimeout(function () { s.style.display = 'none'; }, 600);
    }, 1200);
}

function initNavigation() {
    var navItems = document.querySelectorAll('.nav-item');
    var pages = document.querySelectorAll('.page');
    navItems.forEach(function (item) {
        item.addEventListener('click', function () {
            navItems.forEach(function (nav) { nav.classList.remove('active'); });
            pages.forEach(function (page) { page.classList.remove('active'); });
            this.classList.add('active');
            document.getElementById(this.getAttribute('data-target')).classList.add('active');
        });
    });
}

// ================= 图片工具 =================
var imgResolveCache = {};

function resolveImgSrc(imageURI, callback) {
    if (!imageURI) return callback && callback("");
    if (imageURI.indexOf('data:') === 0 || imageURI.indexOf('http') === 0) return callback && callback(imageURI);
    if (imgResolveCache[imageURI]) return callback && callback(imgResolveCache[imageURI]);

    if (window.resolveLocalFileSystemURL) {
        window.resolveLocalFileSystemURL(imageURI, function (fileEntry) {
            fileEntry.file(function (file) {
                var reader = new FileReader();
                reader.onloadend = function (e) {
                    imgResolveCache[imageURI] = e.target.result;
                    callback(e.target.result);
                };
                reader.onerror = function () { callback(imageURI); };
                reader.readAsDataURL(file);
            }, function () { callback(imageURI); });
        }, function () { callback(imageURI); });
    } else {
        callback(imageURI);
    }
}

function resolveAllImages(container) {
    var imgs = container.querySelectorAll('img[data-fsrc]');
    for (var i = 0; i < imgs.length; i++) {
        (function (img) {
            var uri = img.getAttribute('data-fsrc');
            img.removeAttribute('data-fsrc');
            resolveImgSrc(uri, function (data) { img.src = data; });
        })(imgs[i]);
    }
}

function buildImageHtml(imageSrc) {
    if (!imageSrc) {
        return '<div style="width: 100px; height: 100px; background: #eee; border-radius: 8px; margin-right: 15px; display:flex; justify-content:center; align-items:center; color:#aaa;">无图</div>';
    }
    if (imageSrc.indexOf('data:') === 0 || imageSrc.indexOf('http') === 0) {
        return '<img src="' + imageSrc + '" style="width: 100px; height: 100px; object-fit: cover; border-radius: 8px; margin-right: 15px; background: #eee;" onerror="this.onerror=null;this.style.display=\'none\';">';
    }
    return '<img data-fsrc="' + imageSrc + '" src="" style="width: 100px; height: 100px; object-fit: cover; border-radius: 8px; margin-right: 15px; background: #eee;">';
}

function fmtTime(ts) {
    var d = new Date(ts);
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
}

// ================= 图鉴模块 =================
var currentCatImageURI = "";
var editingCatId = null; // null 表示新增
var catCache = {};

// 选择图片来源：拍照 或 从相册选择
function pickImage(callback, failCallback, opts) {
    var size = (opts && opts.targetWidth) || 800;
    var doPick = function (source) {
        navigator.camera.getPicture(callback, failCallback, {
            quality: 50,
            destinationType: Camera.DestinationType.FILE_URI,
            sourceType: source,
            correctOrientation: true,
            targetWidth: size,
            targetHeight: (opts && opts.targetHeight) || size
        });
    };

    if (navigator.notification && navigator.notification.confirm) {
        navigator.notification.confirm('请选择图片来源', function (idx) {
            if (idx === 1) doPick(Camera.PictureSourceType.CAMERA);
            else if (idx === 2) doPick(Camera.PictureSourceType.PHOTOLIBRARY);
        }, '添加照片', ['拍照', '从相册选择', '取消']);
    } else {
        doPick(Camera.PictureSourceType.CAMERA);
    }
}

// 用户取消不算错误，静默处理
function onPickImageFail(message) {
    var msg = String(message || '').toLowerCase();
    if (msg.indexOf('no image selected') >= 0 || msg.indexOf('cancel') >= 0 || msg.indexOf('取消') >= 0) return;
    alert('获取图片失败: ' + message);
}

function takeCatPhoto() {
    pickImage(function (imageURI) {
        currentCatImageURI = imageURI;
        resolveImgSrc(imageURI, function (dataUrl) {
            var img = document.getElementById('catImagePreview');
            img.src = dataUrl;
            img.style.display = 'block';
        });
    }, onPickImageFail);
}

function onPhotoFail(message) { onPickImageFail(message); }

function resetCatForm() {
    editingCatId = null;
    currentCatImageURI = "";
    document.getElementById('addCatTitle').innerText = '录入新猫咪';
    document.getElementById('btnSaveCat').innerText = '保存图鉴';
    document.getElementById('catImagePreview').style.display = 'none';
    document.getElementById('catImagePreview').src = '';
    document.getElementById('catName').value = '';
    document.getElementById('catPersonality').value = '';
    document.getElementById('catLocation').value = '';
}

// 保存图鉴（管理员操作，需要联网）
function saveNewCat() {
    var name = document.getElementById('catName').value.trim();
    var personality = document.getElementById('catPersonality').value.trim();
    var location = document.getElementById('catLocation').value.trim();
    if (!name) return alert("猫咪名字不能为空！");
    if (!editingCatId && !currentCatImageURI) return alert("请先拍照！");
    if (!isOnline()) return alert('图鉴维护需要联网操作');

    var submit = function (imageUrl) {
        var payload = { name: name, location: location, personality: personality, image: imageUrl };

        if (editingCatId) {
            if (!payload.image) payload.image = (catCache[editingCatId] || {}).image || null;
            apiRequest('/api/cats/' + editingCatId, 'PUT', payload).then(function () {
                db.executeSql('UPDATE cats SET name=?, location=?, personality=?, image=? WHERE id=?',
                    [name, location, personality, payload.image, editingCatId]);
                alert("图鉴已更新！");
                document.getElementById('addCatModal').style.display = 'none';
                resetCatForm();
                loadCats();
                syncNow();
            }).catch(function (err) { alert("更新失败: " + err.message); });
        } else {
            var id = uuid();
            payload.id = id;
            apiRequest('/api/cats', 'POST', payload).then(function () {
                var t = Date.now();
                db.executeSql(`INSERT OR REPLACE INTO cats
                    (id, name, location, personality, image, checkin_count, created_at, updated_at, deleted, synced)
                    VALUES (?,?,?,?,?,0,?,?,0,1)`, [id, name, location, personality, imageUrl, t, t]);
                alert("图鉴录入成功！");
                document.getElementById('addCatModal').style.display = 'none';
                resetCatForm();
                loadCats();
                syncNow();
            }).catch(function (err) { alert("保存失败: " + err.message); });
        }
    };

    if (currentCatImageURI && currentCatImageURI.indexOf('http') !== 0) {
        uploadLocalImage(currentCatImageURI).then(submit).catch(function (err) {
            alert('图片上传失败：' + err.message);
        });
    } else {
        submit(currentCatImageURI || null);
    }
}

function startEditCat() {
    var cat = catCache[currentCatId];
    if (!cat) return;
    document.getElementById('catDetailModal').style.display = 'none';
    resetCatForm();
    editingCatId = cat.id;
    document.getElementById('addCatTitle').innerText = '编辑猫咪';
    document.getElementById('btnSaveCat').innerText = '保存修改';
    document.getElementById('catName').value = cat.name || '';
    document.getElementById('catPersonality').value = cat.personality || '';
    document.getElementById('catLocation').value = cat.location || '';
    if (cat.image) {
        currentCatImageURI = cat.image;
        resolveImgSrc(cat.image, function (src) {
            var img = document.getElementById('catImagePreview');
            img.src = src;
            img.style.display = 'block';
        });
    }
    document.getElementById('addCatModal').style.display = 'flex';
}

function deleteCat() {
    if (!currentCatId) return;
    if (!isOnline()) return alert('图鉴维护需要联网操作');
    var cat = catCache[currentCatId];
    if (!confirm('确定要删除「' + (cat ? cat.name : '') + '」的图鉴吗？删除后不可恢复。')) return;

    apiRequest('/api/cats/' + currentCatId, 'DELETE').then(function () {
        db.executeSql('DELETE FROM cats WHERE id = ?', [currentCatId]);
        alert("图鉴已删除");
        document.getElementById('catDetailModal').style.display = 'none';
        currentCatId = null;
        loadCats();
        syncNow();
    }).catch(function (err) { alert("删除失败: " + err.message); });
}

function loadCats() {
    db.executeSql('SELECT * FROM cats WHERE deleted = 0 ORDER BY created_at DESC', [], function (res) {
        var catList = document.getElementById('catList');
        catList.innerHTML = "";
        catCache = {};

        if (res.rows.length === 0) {
            catList.innerHTML = "<p style='text-align:center; color:#999;'>暂无图鉴，等待管理员添加~</p>";
            return;
        }

        for (var i = 0; i < res.rows.length; i++) {
            var cat = res.rows.item(i);
            catCache[cat.id] = cat;
            var imgHtml = buildImageHtml(cat.image || cat.local_image);

            catList.innerHTML +=
                '<div data-cat-id="' + cat.id + '" style="display: flex; background: white; padding: 10px; border-radius: 10px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); margin-bottom: 10px; cursor: pointer;">' +
                    imgHtml +
                    '<div style="flex: 1; display: flex; flex-direction: column; justify-content: center;">' +
                        '<h3 style="margin: 0 0 5px 0; font-size: 18px;">' + cat.name + '</h3>' +
                        '<p style="margin: 0 0 5px 0; font-size: 13px; color: #666;">📍 ' + (cat.location || '未知地点') + '</p>' +
                        '<p style="margin: 0; font-size: 13px; color: #888;">标签: ' + (cat.personality || '无') + '</p>' +
                    '</div>' +
                '</div>';
        }
        resolveAllImages(catList);

        if (!catList._bound) {
            catList.addEventListener('click', function (e) {
                var target = e.target.closest('[data-cat-id]');
                if (target) openCatDetail(target.getAttribute('data-cat-id'));
            });
            catList._bound = true;
        }
    }, function (err) { console.error("加载图鉴失败", err); });
}

// ================= 猫咪详情 / 打卡 =================
function openCatDetail(id) {
    var cat = catCache[id];
    if (!cat) return;
    currentCatId = id;

    var detailImg = document.getElementById('detailCatImg');
    detailImg.style.display = 'block';
    detailImg.onerror = null;
    var imgSrc = cat.image || cat.local_image;
    if (imgSrc) {
        resolveImgSrc(imgSrc, function (data) { detailImg.src = data; });
    } else {
        detailImg.style.display = 'none';
    }

    document.getElementById('detailCatName').innerText = cat.name;
    document.getElementById('detailCatInfo').innerHTML = '📍 出没地点：' + (cat.location || '未知') + '<br>😺 性格标签：' + (cat.personality || '无');
    document.getElementById('btnCheckIn').innerText = '投喂打卡 (已打卡 ' + (cat.checkin_count || 0) + ' 次)';

    var u = currentUser();
    document.getElementById('adminCatActions').style.display = (u && u.role === 1) ? 'block' : 'none';
    document.getElementById('catDetailModal').style.display = 'flex';
}

// 打卡：支持离线（本地计数 +1，入队后自动同步）
function doCheckIn() {
    if (!currentCatId) return;
    var id = uuid();
    db.executeSql('UPDATE cats SET checkin_count = checkin_count + 1 WHERE id = ?', [currentCatId], function () {
        enqueueOp('checkin', 'create', { id: id, cat_id: currentCatId, created_at: Date.now() });
        navigator.notification.alert("打卡成功！猫咪很喜欢你~", null, "提示");
        document.getElementById('catDetailModal').style.display = 'none';
        loadCats();
    }, function (err) { alert("打卡失败: " + err.message); });
}

// ================= 发布模块（支持离线） =================
var currentPostImageURI = "";
var postCache = {};

function takePostPhoto() {
    pickImage(function (imageURI) {
        currentPostImageURI = imageURI;
        resolveImgSrc(imageURI, function (src) {
            var img = document.getElementById('postImagePreview');
            img.src = src;
            img.style.display = 'block';
        });
    }, onPickImageFail);
}

function resetPostForm() {
    document.getElementById('postContent').value = '';
    document.getElementById('charCount').innerText = '0';
    document.getElementById('postImagePreview').style.display = 'none';
    document.getElementById('postImagePreview').src = '';
    currentPostImageURI = "";
}

function publishPost() {
    var content = document.getElementById('postContent').value.trim();
    var u = currentUser();
    if (!u) return alert("请先登录！");
    if (!content && !currentPostImageURI) return alert("请输入文字或添加照片！");
    if (content.length > 200) return alert("文案不能超过200字！");

    var id = uuid();
    var t = Date.now();

    // 先把图片复制到持久目录，防止离线排队期间临时文件被系统清理
    persistImage(currentPostImageURI, function (savedUri) {
        db.executeSql(`INSERT INTO posts
            (id, user_id, author_name, author_avatar, content, image, local_image, location,
             like_count, comment_count, is_liked, created_at, updated_at, deleted, synced)
            VALUES (?,?,?,?,?,NULL,?,NULL,0,0,0,?,?,0,0)`,
            [id, u.id, u.nickname || u.username, u.avatar || null, content, savedUri || null, t, t],
            function () {
                enqueueOp('post', 'create', { id: id, content: content, created_at: t }, savedUri || null);

                alert("发布成功！" + (isOnline() ? '' : '（当前离线，已保存到本地，联网后自动同步）'));
                resetPostForm();
                document.querySelector('.nav-item[data-target="page-home"]').click();
                loadPosts();
                loadMyPosts();
            },
            function (err) { alert("发布失败: " + err.message); });
    });
}

function loadPosts() {
    db.executeSql('SELECT * FROM posts WHERE deleted = 0 ORDER BY created_at DESC', [], function (res) {
        var postList = document.getElementById('postList');
        postList.innerHTML = "";
        postCache = {};

        if (res.rows.length === 0) {
            postList.innerHTML = "<p style='text-align:center; color:#999;'>还没有人发布动态，快去分享吧~</p>";
            return;
        }

        for (var i = 0; i < res.rows.length; i++) {
            var post = res.rows.item(i);
            postCache[post.id] = post;

            var username = post.author_name || '匿名';
            var initial = username.charAt(0).toUpperCase();
            var liked = !!post.is_liked;
            var timeStr = fmtTime(post.created_at);

            // 自己的动态优先取当前登录态里的最新头像，避免改名/换头像后卡片不刷新
            var me = currentUser();
            var avatarSrc = (me && post.user_id === me.id && me.avatar) ? me.avatar : post.author_avatar;
            var avatarHtml;
            if (avatarSrc) {
                if (avatarSrc.indexOf('http') === 0 || avatarSrc.indexOf('data:') === 0) {
                    avatarHtml = '<img class="post-avatar" src="' + avatarSrc + '" style="object-fit:cover;">';
                } else {
                    avatarHtml = '<img class="post-avatar" data-fsrc="' + avatarSrc + '" src="" style="object-fit:cover;">';
                }
            } else {
                avatarHtml = '<div class="post-avatar">' + initial + '</div>';
            }

            var imgHtml = "";
            var imgSrc = post.image || post.local_image;
            if (imgSrc) {
                if (imgSrc.indexOf('data:') === 0 || imgSrc.indexOf('http') === 0) {
                    imgHtml = '<img src="' + imgSrc + '" class="post-image" onerror="this.style.display=\'none\'">';
                } else {
                    imgHtml = '<img data-fsrc="' + imgSrc + '" src="" class="post-image">';
                }
            }
            var contentHtml = post.content ? '<div class="post-text">' + post.content + '</div>' : "";
            var pendingHtml = post.synced ? '' : '<span style="font-size:11px;color:#faad14;margin-left:6px;">待同步</span>';

            postList.innerHTML +=
                '<div class="post-card" data-post-id="' + post.id + '">' +
                    '<div class="post-header">' +
                        avatarHtml +
                        '<div class="post-user">' + username + pendingHtml + '</div>' +
                        '<div class="post-time">' + timeStr + '</div>' +
                    '</div>' +
                    contentHtml + imgHtml +
                    '<div style="display: flex; justify-content: space-around; margin-top: 12px; padding-top: 10px; border-top: 1px solid #f0f0f0;">' +
                        '<button data-action="like" data-pid="' + post.id + '" style="background:none; border:none; font-size:14px; color:' + (liked ? '#ff4d4f' : '#999') + '; cursor:pointer;">' + (liked ? '❤️' : '🤍') + ' 赞 ' + (post.like_count || 0) + '</button>' +
                        '<button data-action="toggle-comment" data-pid="' + post.id + '" style="background:none; border:none; font-size:14px; color:#4facfe; cursor:pointer;">💬 评论 ' + (post.comment_count || 0) + '</button>' +
                    '</div>' +
                    '<div class="comment-section" data-comment-section="' + post.id + '" style="display:none;">' +
                        '<div data-comment-list="' + post.id + '"></div>' +
                        '<div style="display:flex; margin-top:8px;">' +
                            '<input class="comment-input" data-comment-input="' + post.id + '" placeholder="说点什么..." maxlength="100">' +
                            '<button class="comment-send" data-action="send-comment" data-pid="' + post.id + '">发送</button>' +
                        '</div>' +
                    '</div>' +
                '</div>';
        }

        resolveAllImages(postList);

        if (!postList._bound) {
            postList.addEventListener('click', function (e) {
                var btn = e.target.closest('[data-action]');
                if (!btn) return;
                var pid = btn.getAttribute('data-pid');
                var action = btn.getAttribute('data-action');
                if (action === 'like') toggleLike(pid);
                else if (action === 'toggle-comment') toggleComments(pid);
                else if (action === 'send-comment') sendComment(pid);
            });
            postList.addEventListener('keydown', function (e) {
                if (e.key === 'Enter' && e.target.hasAttribute('data-comment-input')) {
                    sendComment(e.target.getAttribute('data-comment-input'));
                }
            });
            postList._bound = true;
        }
    }, function (err) { console.error("加载动态失败", err); });
}

// 点赞：本地立即生效 + 入队（同步最终状态，天然幂等）
function toggleLike(postId) {
    if (!currentUser()) return alert("请先登录再点赞！");
    var post = postCache[postId];
    if (!post) return;

    var newLiked = post.is_liked ? 0 : 1;
    var newCount = Math.max(0, (post.like_count || 0) + (newLiked ? 1 : -1));

    db.executeSql('UPDATE posts SET is_liked = ?, like_count = ? WHERE id = ?', [newLiked, newCount, postId], function () {
        enqueueOp('like', 'set', { post_id: postId, liked: newLiked });
        loadPosts();
    });
}

// ================= 评论（支持离线） =================
function toggleComments(postId) {
    var section = document.querySelector('[data-comment-section="' + postId + '"]');
    if (!section) return;
    if (section.style.display === 'none') {
        section.style.display = 'block';
        loadComments(postId);
    } else {
        section.style.display = 'none';
    }
}

function loadComments(postId) {
    db.executeSql('SELECT * FROM comments WHERE post_id = ? AND deleted = 0 ORDER BY created_at ASC', [postId], function (res) {
        var list = document.querySelector('[data-comment-list="' + postId + '"]');
        if (!list) return;
        list.innerHTML = "";

        if (res.rows.length === 0) {
            list.innerHTML = "<div class='comment-empty'>还没有评论，来抢沙发~</div>";
            return;
        }
        for (var i = 0; i < res.rows.length; i++) {
            var c = res.rows.item(i);
            list.innerHTML += "<div class='comment-item'><span class='cu'>" + (c.author_name || '匿名') + "：</span>" + (c.content || '') + "</div>";
        }
    }, function (err) { console.error("加载评论失败", err); });
}

function sendComment(postId) {
    var input = document.querySelector('[data-comment-input="' + postId + '"]');
    if (!input) return;
    var text = input.value.trim();
    if (!text) return alert("请输入评论内容");

    var u = currentUser();
    if (!u) return alert("请先登录后再评论！");

    var id = uuid();
    var t = Date.now();
    db.executeSql(`INSERT INTO comments (id, post_id, user_id, author_name, content, created_at, updated_at, deleted, synced)
                   VALUES (?,?,?,?,?,?,?,0,0)`,
        [id, postId, u.id, u.nickname || u.username, text, t, t],
        function () {
            enqueueOp('comment', 'create', { id: id, post_id: postId, content: text, created_at: t });
            db.executeSql('UPDATE posts SET comment_count = comment_count + 1 WHERE id = ?', [postId]);
            input.value = '';
            loadComments(postId);
            refreshCommentCount(postId);
        },
        function (err) { alert("评论失败: " + err.message); });
}

function refreshCommentCount(postId) {
    db.executeSql('SELECT COUNT(*) AS c FROM comments WHERE post_id = ? AND deleted = 0', [postId], function (res) {
        var n = res.rows.item(0).c;
        var btn = document.querySelector('[data-action="toggle-comment"][data-pid="' + postId + '"]');
        if (btn) btn.innerText = '💬 评论 ' + n;
    }, function () { });
}

// ================= 我的发布（支持离线删除） =================
function loadMyPosts() {
    var u = currentUser();
    if (!u) return;

    db.executeSql('SELECT * FROM posts WHERE user_id = ? AND deleted = 0 ORDER BY created_at DESC', [u.id], function (res) {
        var myPostList = document.getElementById('myPostList');
        myPostList.innerHTML = "";

        if (res.rows.length === 0) {
            myPostList.innerHTML = "<p style='color:#999; font-size:14px;'>你还没有发布过动态</p>";
            return;
        }

        for (var i = 0; i < res.rows.length; i++) {
            var post = res.rows.item(i);
            myPostList.innerHTML +=
                '<div data-post-id="' + post.id + '" style="background: #f9f9f9; padding: 10px; border-radius: 8px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center;">' +
                    '<div style="font-size: 14px; color: #333; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">' + (post.content || "分享了图片") + '</div>' +
                    '<button data-delete-post="' + post.id + '" style="background: none; border: none; color: #ff4d4f; margin-left: 10px; cursor: pointer;">删除</button>' +
                '</div>';
        }

        if (!myPostList._bound) {
            myPostList.addEventListener('click', function (e) {
                var btn = e.target.closest('[data-delete-post]');
                if (btn) deleteMyPost(btn.getAttribute('data-delete-post'));
            });
            myPostList._bound = true;
        }
    }, function (err) { console.error("加载我的动态失败", err); });
}

function deleteMyPost(postId) {
    if (!confirm("确定要删除这条动态吗？")) return;

    db.executeSql('UPDATE posts SET deleted = 1 WHERE id = ?', [postId], function () {
        db.executeSql('UPDATE comments SET deleted = 1 WHERE post_id = ?', [postId]);
        enqueueOp('post', 'delete', { id: postId });
        alert("已删除" + (isOnline() ? '' : '（离线删除，联网后同步到云端）'));
        loadMyPosts();
        loadPosts();
    }, function (err) { alert("删除失败: " + err.message); });
}

// ================= 启动时立即应用主题 =================
applyTheme(localStorage.getItem('theme') || 'light');

// 兜底：若 deviceready 未触发（如浏览器预览），3 秒后也隐藏启动页
setTimeout(function () {
    var s = document.getElementById('splashScreen');
    if (s && s.style.display !== 'none' && !s.classList.contains('hide')) {
        s.classList.add('hide');
        setTimeout(function () { s.style.display = 'none'; }, 600);
    }
}, 3000);
