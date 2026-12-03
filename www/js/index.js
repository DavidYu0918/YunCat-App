document.addEventListener('deviceready', onDeviceReady, false);

var db = null;
var currentCatId = 0;

function onDeviceReady() {
    // 启动页：短暂展示后淡出
    hideSplashScreen();

    // 1. 初始化数据库
    db = window.sqlitePlugin.openDatabase({ name: 'yuncat.db', location: 'default' }, function() {
        initTables();
    }, function(err) {
        alert('数据库打开失败: ' + err.message);
    });

    // 2. 绑定登录注册事件
    document.getElementById('btnLogin').addEventListener('click', doLogin);
    document.getElementById('btnRegister').addEventListener('click', doRegister);
    document.getElementById('btnLogout').addEventListener('click', doLogout);
    document.getElementById('btnDeleteAccount').addEventListener('click', deleteAccount);

    // 注册身份切换：选管理员时才显示邀请码输入框
    var regRoles = document.querySelectorAll('input[name="regRole"]');
    for (var r = 0; r < regRoles.length; r++) {
        regRoles[r].addEventListener('change', function() {
            var isAdmin = this.value === '1';
            var codeInput = document.getElementById('authAdminCode');
            codeInput.style.display = isAdmin ? 'block' : 'none';
            if (!isAdmin) codeInput.value = '';
        });
    }

    // 3. 检查是否已登录
    checkLoginStatus();

    // 绑定图鉴相关按钮
    document.getElementById('btnShowAddCat').addEventListener('click', function() {
        resetCatForm();
        document.getElementById('addCatModal').style.display = 'flex';
    });
    document.getElementById('btnCancelCat').addEventListener('click', function() {
        document.getElementById('addCatModal').style.display = 'none';
        resetCatForm();
    });
    document.getElementById('btnTakeCatPhoto').addEventListener('click', takeCatPhoto);
    document.getElementById('btnSaveCat').addEventListener('click', saveNewCat);

    // 管理员：编辑 / 删除图鉴
    document.getElementById('btnEditCat').addEventListener('click', startEditCat);
    document.getElementById('btnDeleteCat').addEventListener('click', deleteCat);

    // 绑定发布模块按钮
    document.getElementById('postContent').addEventListener('input', function() {
        document.getElementById('charCount').innerText = this.value.length;
    });
    document.getElementById('btnAddPostPhoto').addEventListener('click', takePostPhoto);
    document.getElementById('btnPublishPost').addEventListener('click', publishPost);

    // 绑定猫咪详情和打卡按钮
    document.getElementById('btnCloseCatDetail').addEventListener('click', function() {
        document.getElementById('catDetailModal').style.display = 'none';
    });
    document.getElementById('btnCheckIn').addEventListener('click', doCheckIn);

    // 绑定关于按钮
    document.getElementById('btnAbout').addEventListener('click', function() {
        navigator.notification.alert("云猫图鉴 v1.0.0\n开发者：张宏发\n版权所有 © 张宏发", null, "关于", "确定");
    });

    // 绑定个人资料编辑
    document.getElementById('btnEditProfile').addEventListener('click', openEditProfile);
    document.getElementById('btnChangeAvatar').addEventListener('click', changeAvatar);
    document.getElementById('btnCancelProfile').addEventListener('click', function() {
        document.getElementById('editProfileModal').style.display = 'none';
    });
    document.getElementById('btnSaveProfile').addEventListener('click', saveProfile);

    // 绑定主题切换
    document.getElementById('btnThemeLight').addEventListener('click', function() { applyTheme('light'); });
    document.getElementById('btnThemeDark').addEventListener('click', function() { applyTheme('dark'); });

    // 应用上次选择的主题
    applyTheme(localStorage.getItem('theme') || 'light');

    // 4. 初始化底部导航（原有的）
    initNavigation();
}

// ================= 数据库初始化 =================
function initTables() {
    // 用户表
    var sqlUsers = "CREATE TABLE IF NOT EXISTS users (uid INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role INTEGER DEFAULT 0)";

    // 猫咪图鉴表（含打卡次数字段）
    var sqlCats = "CREATE TABLE IF NOT EXISTS cats (cat_id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, habit TEXT, location TEXT, time TEXT, personality TEXT, image TEXT, checkin_count INTEGER DEFAULT 0)";

    // 动态分享表（含点赞数）
    var sqlPosts = "CREATE TABLE IF NOT EXISTS posts (post_id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, content TEXT, image TEXT, location TEXT, likes INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)";

    // 评论表
    var sqlComments = "CREATE TABLE IF NOT EXISTS comments (comment_id INTEGER PRIMARY KEY AUTOINCREMENT, post_id INTEGER, user_id INTEGER, content TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP)";

    db.sqlBatch([sqlUsers, sqlCats, sqlPosts, sqlComments], function() {
        console.log("所有数据表初始化成功");
        // 迁移：给旧版 cats 表补上 checkin_count 字段（忽略已存在错误）
        db.executeSql("ALTER TABLE cats ADD COLUMN checkin_count INTEGER DEFAULT 0", [], function() {
            console.log("checkin_count 字段迁移完成（或已存在）");
        }, function() {
            // 字段已存在时会报错，忽略即可
        });
        // 迁移：给旧版 posts 表补上 likes 字段
        db.executeSql("ALTER TABLE posts ADD COLUMN likes INTEGER DEFAULT 0", [], function() {
            console.log("likes 字段迁移完成（或已存在）");
        }, function() {});
        // 迁移：给旧版 users 表补上 nickname / avatar 字段
        db.executeSql("ALTER TABLE users ADD COLUMN nickname TEXT", [], function() {}, function() {});
        db.executeSql("ALTER TABLE users ADD COLUMN avatar TEXT", [], function() {}, function() {});
    }, function(error) {
        console.error("表初始化失败: " + error.message);
    });
}

// ================= 登录注册逻辑 =================
function doRegister() {
    var user = document.getElementById('authUsername').value.trim();
    var pass = document.getElementById('authPassword').value.trim();
    if (!user || !pass) return alert('账号密码不能为空');

    // 读取所选的注册身份：0 普通用户 / 1 管理员
    var roleInput = document.querySelector('input[name="regRole"]:checked');
    var role = roleInput ? parseInt(roleInput.value, 10) : 0;

    // 注册管理员必须输入正确邀请码
    if (role === 1) {
        var code = document.getElementById('authAdminCode').value.trim();
        if (code !== 'admin') return alert('管理员邀请码不正确，无法注册管理员账号');
    }

    db.executeSql("INSERT INTO users (username, password, role) VALUES (?, ?, ?)", [user, pass, role], function() {
        alert(role === 1 ? '管理员账号注册成功，请登录！' : '注册成功，请登录！');
    }, function(err) {
        alert('注册失败，可能是用户名已存在: ' + err.message);
    });
}

function doLogin() {
    var user = document.getElementById('authUsername').value.trim();
    var pass = document.getElementById('authPassword').value.trim();
    if (!user || !pass) return alert('账号密码不能为空');

    db.executeSql("SELECT * FROM users WHERE username = ? AND password = ?", [user, pass], function(res) {
        if (res.rows.length > 0) {
            var dbUser = res.rows.item(0);
            // 保存登录状态到 localStorage
            localStorage.setItem('currentUser', JSON.stringify(dbUser));
            alert('登录成功！');
            checkLoginStatus();
        } else {
            alert('用户名或密码错误');
        }
    }, function(err) {
        alert('登录查询失败: ' + err.message);
    });
}

function doLogout() {
    localStorage.removeItem('currentUser');
    alert('已退出登录');
    checkLoginStatus();
}

// 注销账号：从数据库删除当前账号
function deleteAccount() {
    var userStr = localStorage.getItem('currentUser');
    if (!userStr) return;
    var user = JSON.parse(userStr);

    if (!confirm('确定要注销账号「' + user.username + '」吗？注销后无法恢复！')) return;
    if (!confirm('再次确认：账号信息将从本地数据库删除，确定继续？')) return;

    db.executeSql("DELETE FROM users WHERE uid = ?", [user.uid], function() {
        localStorage.removeItem('currentUser');
        alert('账号已注销');
        checkLoginStatus();
    }, function(err) {
        alert('注销失败: ' + err.message);
    });
}

function checkLoginStatus() {
    var authPage = document.getElementById('authPage');
    var mainContent = document.getElementById('mainContent');
    var bottomNav = document.getElementById('bottomNav');

    var userStr = localStorage.getItem('currentUser');
    
    if (userStr) {
        // 已登录
        var user = JSON.parse(userStr);
        authPage.style.display = 'none';
        mainContent.style.display = 'block';
        bottomNav.style.display = 'flex';
        
        // 更新个人中心显示
        renderProfile(user);

        loadMyPosts(user.uid);
        
        // 如果是管理员，显示添加猫咪按钮
        if (user.role === 1) {
            document.getElementById('btnShowAddCat').style.display = 'block';
        } else {
            document.getElementById('btnShowAddCat').style.display = 'none';
        }
        
        // 每次登录或切换账号，都刷新一下图鉴数据
        loadCats();
        loadPosts(); // 加载首页动态
    } else {
        // 未登录
        authPage.style.display = 'flex';
        mainContent.style.display = 'none';
        bottomNav.style.display = 'none';
        document.getElementById('btnShowAddCat').style.display = 'none';
        document.getElementById('authUsername').value = '';
        document.getElementById('authPassword').value = '';
        // 清空发布表单
        document.getElementById('postContent').value = '';
        document.getElementById('charCount').innerText = '0';
        document.getElementById('postImagePreview').style.display = 'none';
        document.getElementById('postImagePreview').src = '';
        currentPostImageURI = "";
    }
}

// ================= 个人资料 / 主题 =================
var currentAvatarURI = "";

// 渲染个人中心资料
function renderProfile(user) {
    var displayName = user.nickname || user.username;
    document.getElementById('profileUsername').innerText = displayName;
    document.getElementById('profileRole').innerText = user.role === 1 ? "管理员" : "普通用户";
    renderAvatar(document.getElementById('profileAvatar'), user);
}

// 渲染头像（有头像显示图片，否则显示首字母）
function renderAvatar(el, user) {
    if (!el) return;
    if (user.avatar) {
        el.innerHTML = '<img style="width:100%;height:100%;object-fit:cover;border-radius:50%;" src="">';
        var img = el.querySelector('img');
        resolveImgSrc(user.avatar, function(src) { img.src = src; });
    } else {
        el.innerText = (user.username || 'U').charAt(0).toUpperCase();
    }
}

// 打开编辑资料
function openEditProfile() {
    var userStr = localStorage.getItem('currentUser');
    if (!userStr) return;
    var user = JSON.parse(userStr);
    currentAvatarURI = user.avatar || "";

    document.getElementById('editUsername').value = user.username;
    document.getElementById('editNickname').value = user.nickname || '';
    document.getElementById('editOldPassword').value = '';
    document.getElementById('editNewPassword').value = '';
    document.getElementById('editNewPassword2').value = '';
    renderAvatar(document.getElementById('editAvatarPreview'), user);
    document.getElementById('editProfileModal').style.display = 'flex';
}

// 更换头像
function changeAvatar() {
    navigator.camera.getPicture(function(imageURI) {
        currentAvatarURI = imageURI;
        resolveImgSrc(imageURI, function(src) {
            var el = document.getElementById('editAvatarPreview');
            el.innerHTML = '<img style="width:100%;height:100%;object-fit:cover;border-radius:50%;" src="' + src + '">';
        });
    }, function(err) {
        alert('选择头像失败: ' + err);
    }, { quality: 50, destinationType: Camera.DestinationType.FILE_URI, correctOrientation: true, targetWidth: 300, targetHeight: 300 });
}

// 保存个人资料
function saveProfile() {
    var userStr = localStorage.getItem('currentUser');
    if (!userStr) return;
    var user = JSON.parse(userStr);

    var nickname = document.getElementById('editNickname').value.trim();
    var oldPass = document.getElementById('editOldPassword').value;
    var newPass = document.getElementById('editNewPassword').value;
    var newPass2 = document.getElementById('editNewPassword2').value;

    var newPassword = user.password;

    // 只有填写了密码相关字段才走改密流程
    if (oldPass || newPass || newPass2) {
        if (oldPass !== user.password) return alert('原密码不正确');
        if (!newPass) return alert('请输入新密码');
        if (newPass !== newPass2) return alert('两次输入的新密码不一致');
        if (newPass.length < 3) return alert('新密码至少 3 位');
        newPassword = newPass;
    }

    db.transaction(function(tx) {
        tx.executeSql("UPDATE users SET nickname = ?, avatar = ?, password = ? WHERE uid = ?",
            [nickname, currentAvatarURI, newPassword, user.uid]);
    }, function(err) {
        alert('保存失败: ' + err.message);
    }, function() {
        // 同步本地登录态
        user.nickname = nickname;
        user.avatar = currentAvatarURI;
        user.password = newPassword;
        localStorage.setItem('currentUser', JSON.stringify(user));

        renderProfile(user);
        document.getElementById('editProfileModal').style.display = 'none';
        alert('资料已更新');
    });
}

// ================= 主题切换 =================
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

// ================= 启动页 =================
function hideSplashScreen() {
    var s = document.getElementById('splashScreen');
    if (!s) return;
    setTimeout(function() {
        s.classList.add('hide');
        setTimeout(function() { s.style.display = 'none'; }, 600);
    }, 1200);
}

// ================= 底部导航逻辑（保留） =================
function initNavigation() {
    var navItems = document.querySelectorAll('.nav-item');
    var pages = document.querySelectorAll('.page');

    navItems.forEach(function(item) {
        item.addEventListener('click', function() {
            navItems.forEach(function(nav) { nav.classList.remove('active'); });
            pages.forEach(function(page) { page.classList.remove('active'); });

            this.classList.add('active');
            var targetId = this.getAttribute('data-target');
            document.getElementById(targetId).classList.add('active');
        });
    });
}

// ================= 图鉴模块逻辑 =================
var currentCatImageURI = ""; // 存拍照返回的原始文件 URI（短字符串）
var editingCatId = 0;        // 0 表示新增，否则表示正在编辑的猫咪 id

// 通用：把 FILE_URI（含 content:// FileProvider 路径）读成 Base64 数据
// 这样无论 WebView 是否有权限直接访问 content://，Base64 都 100% 能渲染
var imgResolveCache = {}; // 缓存：避免同一张图被反复 resolve

function resolveImgSrc(imageURI, callback) {
    if (!imageURI) return callback && callback("");
    // 已经是 data: URI，直接返回
    if (imageURI.indexOf('data:') === 0) return callback && callback(imageURI);
    // 命中缓存
    if (imgResolveCache[imageURI]) return callback && callback(imgResolveCache[imageURI]);

    // 有 cordova-plugin-file：用 resolveLocalFileSystemURL + FileReader 读成 Base64
    if (window.resolveLocalFileSystemURL) {
        window.resolveLocalFileSystemURL(imageURI, function(fileEntry) {
            fileEntry.file(function(file) {
                var reader = new FileReader();
                reader.onloadend = function(e) {
                    imgResolveCache[imageURI] = e.target.result;
                    callback(e.target.result);
                };
                reader.onerror = function() { callback(imageURI); };
                reader.readAsDataURL(file);
            }, function() { callback(imageURI); });
        }, function() {
            // resolve 失败：直接尝试原始 URI（某些 Android 版本 file:// 可能工作）
            callback(imageURI);
        });
    } else {
        // 没有 File 插件：只能直接给原始 URI，img 标签自己尝试
        callback(imageURI);
    }
}

// 调用相机
function takeCatPhoto() {
    navigator.camera.getPicture(function(imageURI) {
        currentCatImageURI = imageURI; // 存原始短 URI 进数据库
        resolveImgSrc(imageURI, function(dataUrl) {
            var img = document.getElementById('catImagePreview');
            img.src = dataUrl;
            img.style.display = 'block';
        });
    }, onPhotoFail, {
        quality: 50,
        destinationType: Camera.DestinationType.FILE_URI,
        sourceType: Camera.PictureSourceType.CAMERA,
        correctOrientation: true,
        targetWidth: 800,
        targetHeight: 800
    });
}

function onPhotoFail(message) {
    alert('拍照失败: ' + message);
}

// 重置图鉴表单（新增 / 编辑共用）
function resetCatForm() {
    editingCatId = 0;
    currentCatImageURI = "";
    document.getElementById('addCatTitle').innerText = '录入新猫咪';
    document.getElementById('btnSaveCat').innerText = '保存图鉴';
    document.getElementById('catImagePreview').style.display = 'none';
    document.getElementById('catImagePreview').src = '';
    document.getElementById('catName').value = '';
    document.getElementById('catPersonality').value = '';
    document.getElementById('catLocation').value = '';
}

// 保存图鉴（新增或编辑）
function saveNewCat() {
    var name = document.getElementById('catName').value.trim();
    var personality = document.getElementById('catPersonality').value.trim();
    var location = document.getElementById('catLocation').value.trim();

    if (!name) return alert("猫咪名字不能为空！");

    if (editingCatId) {
        // 编辑模式：图片可保留原图
        var updateSql = "UPDATE cats SET name = ?, location = ?, personality = ?, image = ? WHERE cat_id = ?";
        db.transaction(function(tx) {
            tx.executeSql(updateSql, [name, location, personality, currentCatImageURI, editingCatId]);
        }, function(err) {
            alert("更新失败: " + err.message);
        }, function() {
            alert("图鉴已更新！");
            document.getElementById('addCatModal').style.display = 'none';
            resetCatForm();
            loadCats();
        });
    } else {
        if (!currentCatImageURI) return alert("请先拍照！");
        var insertSql = "INSERT INTO cats (name, location, personality, image) VALUES (?, ?, ?, ?)";
        db.transaction(function(tx) {
            tx.executeSql(insertSql, [name, location, personality, currentCatImageURI]);
        }, function(err) {
            alert("保存失败: " + err.message);
        }, function() {
            alert("图鉴录入成功！");
            document.getElementById('addCatModal').style.display = 'none';
            resetCatForm();
            loadCats();
        });
    }
}

// 管理员：进入编辑模式
function startEditCat() {
    var cat = catCache[currentCatId];
    if (!cat) return;
    document.getElementById('catDetailModal').style.display = 'none';
    resetCatForm();
    editingCatId = cat.cat_id;
    document.getElementById('addCatTitle').innerText = '编辑猫咪';
    document.getElementById('btnSaveCat').innerText = '保存修改';
    document.getElementById('catName').value = cat.name || '';
    document.getElementById('catPersonality').value = cat.personality || '';
    document.getElementById('catLocation').value = cat.location || '';
    if (cat.image) {
        currentCatImageURI = cat.image; // 没重新拍照就保留原图
        resolveImgSrc(cat.image, function(src) {
            var img = document.getElementById('catImagePreview');
            img.src = src;
            img.style.display = 'block';
        });
    }
    document.getElementById('addCatModal').style.display = 'flex';
}

// 管理员：删除图鉴
function deleteCat() {
    if (!currentCatId) return;
    var cat = catCache[currentCatId];
    var catName = cat ? cat.name : '';
    if (!confirm('确定要删除「' + catName + '」的图鉴吗？删除后不可恢复。')) return;

    db.executeSql("DELETE FROM cats WHERE cat_id = ?", [currentCatId], function() {
        alert("图鉴已删除");
        document.getElementById('catDetailModal').style.display = 'none';
        currentCatId = 0;
        loadCats();
    }, function(err) {
        alert("删除失败: " + err.message);
    });
}

// 为所有带 data-fsrc 的图片异步 resolve（FILE_URI → Base64 data: URI）
function resolveAllImages(container) {
    var imgs = container.querySelectorAll('img[data-fsrc]');
    for (var i = 0; i < imgs.length; i++) {
        (function(img) {
            var uri = img.getAttribute('data-fsrc');
            img.removeAttribute('data-fsrc'); // 避免重复 resolve
            resolveImgSrc(uri, function(data) {
                img.src = data;
            });
        })(imgs[i]);
    }
}

// 渲染单张图片：用占位符 + data-fsrc，后续 resolveAllImages 统一替换
function buildImageHtml(imageSrc) {
    if (!imageSrc) {
        return '<div style="width: 100px; height: 100px; background: #eee; border-radius: 8px; margin-right: 15px; display:flex; justify-content:center; align-items:center; color:#aaa;">无图</div>';
    }
    // 已经是 data: URI 或 http(s):// ，可以直接渲染
    if (imageSrc.indexOf('data:') === 0 || imageSrc.indexOf('http') === 0) {
        return '<img src="' + imageSrc + '" style="width: 100px; height: 100px; object-fit: cover; border-radius: 8px; margin-right: 15px; background: #eee;" onerror="this.onerror=null;this.style.display=\'none\';">';
    }
    // content:// 或 file:// 等本地 URI：用 data-fsrc 占位，后续异步 resolve
    return '<img data-fsrc="' + imageSrc + '" src="" style="width: 100px; height: 100px; object-fit: cover; border-radius: 8px; margin-right: 15px; background: #eee;">';
}

// 图鉴卡片数据缓存，避免 onclick 引号嵌套地狱
var catCache = [];

// 从数据库读取并渲染卡片
function loadCats() {
    db.executeSql("SELECT * FROM cats ORDER BY cat_id DESC", [], function(res) {
        var catList = document.getElementById('catList');
        catList.innerHTML = "";
        catCache = [];

        if (res.rows.length === 0) {
            catList.innerHTML = "<p style='text-align:center; color:#999;'>暂无图鉴，等待管理员添加~</p>";
            return;
        }

        for (var i = 0; i < res.rows.length; i++) {
            var cat = res.rows.item(i);
            catCache[cat.cat_id] = cat; // 缓存一份
            var imgHtml = buildImageHtml(cat.image);

            var card =
                '<div data-cat-id="' + cat.cat_id + '" style="display: flex; background: white; padding: 10px; border-radius: 10px; box-shadow: 0 2px 8px rgba(0,0,0,0.05); margin-bottom: 10px; cursor: pointer;">' +
                    imgHtml +
                    '<div style="flex: 1; display: flex; flex-direction: column; justify-content: center;">' +
                        '<h3 style="margin: 0 0 5px 0; font-size: 18px;">' + cat.name + '</h3>' +
                        '<p style="margin: 0 0 5px 0; font-size: 13px; color: #666;">📍 ' + (cat.location || '未知地点') + '</p>' +
                        '<p style="margin: 0; font-size: 13px; color: #888;">标签: ' + (cat.personality || '无') + '</p>' +
                    '</div>' +
                '</div>';
            catList.innerHTML += card;
        }

        // 🔑 关键：渲染完卡片后，把所有 content:// / file:// 图片异步 resolve 成 Base64
        resolveAllImages(catList);

        // 用事件委托：catList 上统一监听点击，避免每张卡片单独绑 onclick
        if (!catList._bound) {
            catList.addEventListener('click', function(e) {
                var target = e.target.closest('[data-cat-id]');
                if (target) {
                    var id = parseInt(target.getAttribute('data-cat-id'), 10);
                    var c = catCache[id];
                    if (c) openCatDetail(c.cat_id, c.name, c.image, c.location, c.personality, c.checkin_count || 0);
                }
            });
            catList._bound = true;
        }
    }, function(err) {
        console.error("加载图鉴失败: " + err.message);
    });
}

// ================= 发布模块逻辑 =================
var currentPostImageURI = "";

function takePostPhoto() {
    navigator.camera.getPicture(function(imageURI) {
        currentPostImageURI = imageURI;
        resolveImgSrc(imageURI, function(src) {
            var img = document.getElementById('postImagePreview');
            img.src = src;
            img.style.display = 'block';
        });
    }, function(err) {
        alert("拍照失败: " + err);
    }, { quality: 50, destinationType: Camera.DestinationType.FILE_URI, correctOrientation: true, targetWidth: 800, targetHeight: 800 });
}

function publishPost() {
    var content = document.getElementById('postContent').value.trim();
    var currentUserStr = localStorage.getItem('currentUser');
    
    if (!currentUserStr) return alert("请先登录！");
    var user = JSON.parse(currentUserStr);

    if (!content && !currentPostImageURI) {
        return alert("请输入文字或添加照片！");
    }
    if (content.length > 200) {
        return alert("文案不能超过200字！");
    }

    // 🔑 用 transaction 包裹 INSERT，确保 commit 成功后再刷新（cordova-sqlite-storage 在某些版本里连续 executeSql 会有缓存延迟）
    db.transaction(function(tx) {
        tx.executeSql("INSERT INTO posts (user_id, content, image) VALUES (?, ?, ?)",
            [user.uid, content, currentPostImageURI]);
    }, function(err) {
        alert("发布失败: " + err.message);
    }, function() {
        // transaction 完全 commit 后才走到这里
        alert("发布成功！");
        // 清空表单
        document.getElementById('postContent').value = '';
        document.getElementById('charCount').innerText = '0';
        currentPostImageURI = "";
        document.getElementById('postImagePreview').style.display = 'none';
        document.getElementById('postImagePreview').src = '';
        
        // 切换到首页并刷新
        document.querySelector('.nav-item[data-target="page-home"]').click();
        loadPosts();          // 刷新首页动态
        loadMyPosts(user.uid); // 刷新"我的发布"（可能用户就在我的页面发布）
    });
}

// 首页动态卡片缓存
var postCache = [];

// 检查当前用户是否已点赞过这条动态
function isLikedByMe(postId) {
    var userStr = localStorage.getItem('currentUser');
    if (!userStr) return false;
    var user = JSON.parse(userStr);
    var key = 'liked_' + user.uid + '_' + postId;
    return localStorage.getItem(key) === '1';
}

function toggleLike(postId) {
    var userStr = localStorage.getItem('currentUser');
    if (!userStr) return alert("请先登录再点赞！");
    var user = JSON.parse(userStr);
    var key = 'liked_' + user.uid + '_' + postId;
    var liked = localStorage.getItem(key) === '1';
    if (liked) {
        localStorage.setItem(key, '0');
        db.executeSql("UPDATE posts SET likes = likes - 1 WHERE post_id = ?", [postId], function() {
            loadPosts();
        });
    } else {
        localStorage.setItem(key, '1');
        db.executeSql("UPDATE posts SET likes = likes + 1 WHERE post_id = ?", [postId], function() {
            loadPosts();
        });
    }
}

function sharePost(postId) {
    var p = postCache[postId];
    if (!p) return;
    var text = (p.content || '') + '\n——来自云大寻猫记';
    if (navigator.share) {
        navigator.share({ title: '云大寻猫记', text: text }).catch(function() {});
    } else {
        // 不支持 Web Share API 时，弹 prompt 让用户手动复制
        prompt("复制文案去分享给朋友吧~", text);
    }
}

// 加载动态列表（用 LEFT JOIN 防止丢数据）
function loadPosts() {
    var sql = "SELECT posts.*, users.username, users.nickname, " +
              "(SELECT COUNT(*) FROM comments c WHERE c.post_id = posts.post_id) AS comment_count " +
              "FROM posts LEFT JOIN users ON posts.user_id = users.uid " +
              "ORDER BY posts.created_at DESC";
    
    db.executeSql(sql, [], function(res) {
        var postList = document.getElementById('postList');
        postList.innerHTML = "";
        postCache = [];

        if (res.rows.length === 0) {
            postList.innerHTML = "<p style='text-align:center; color:#999;'>还没有人发布动态，快去分享吧~</p>";
            return;
        }

        for (var i = 0; i < res.rows.length; i++) {
            var post = res.rows.item(i);
            postCache[post.post_id] = post;
            var username = post.nickname || post.username || '匿名';
            var initial = username.charAt(0).toUpperCase();
            var liked = isLikedByMe(post.post_id);
            
            // 格式化时间
            var date = new Date(post.created_at);
            var timeStr = (date.getMonth()+1) + "月" + date.getDate() + "日 " + date.getHours() + ":" + (date.getMinutes()<10?'0':'') + date.getMinutes();
            
            // 动态卡片图片：同样用 data-fsrc 占位，resolveAllImages 统一替换
            var imgHtml = "";
            if (post.image) {
                if (post.image.indexOf('data:') === 0 || post.image.indexOf('http') === 0) {
                    imgHtml = '<img src="' + post.image + '" class="post-image" onerror="this.style.display=\'none\'">';
                } else {
                    imgHtml = '<img data-fsrc="' + post.image + '" src="" class="post-image">';
                }
            }
            var contentHtml = post.content ? '<div class="post-text">' + post.content + '</div>' : "";

            var likeIcon = liked ? '❤️' : '🤍';
            var likeColor = liked ? '#ff4d4f' : '#999';
            var commentCount = post.comment_count || 0;

            var card =
                '<div class="post-card" data-post-id="' + post.post_id + '">' +
                    '<div class="post-header">' +
                        '<div class="post-avatar">' + initial + '</div>' +
                        '<div class="post-user">' + username + '</div>' +
                        '<div class="post-time">' + timeStr + '</div>' +
                    '</div>' +
                    contentHtml +
                    imgHtml +
                    '<div style="display: flex; justify-content: space-around; margin-top: 12px; padding-top: 10px; border-top: 1px solid #f0f0f0;">' +
                        '<button data-action="like" data-pid="' + post.post_id + '" style="background:none; border:none; font-size:14px; color:' + likeColor + '; cursor:pointer;">' + likeIcon + ' 赞 ' + (post.likes || 0) + '</button>' +
                        '<button data-action="toggle-comment" data-pid="' + post.post_id + '" style="background:none; border:none; font-size:14px; color:#4facfe; cursor:pointer;">💬 评论 ' + commentCount + '</button>' +
                        '<button data-action="share" data-pid="' + post.post_id + '" style="background:none; border:none; font-size:14px; color:#999; cursor:pointer;">🔗 分享</button>' +
                    '</div>' +
                    '<div class="comment-section" data-comment-section="' + post.post_id + '" style="display:none;">' +
                        '<div data-comment-list="' + post.post_id + '"></div>' +
                        '<div style="display:flex; margin-top:8px;">' +
                            '<input class="comment-input" data-comment-input="' + post.post_id + '" placeholder="说点什么..." maxlength="100">' +
                            '<button class="comment-send" data-action="send-comment" data-pid="' + post.post_id + '">发送</button>' +
                        '</div>' +
                    '</div>' +
                '</div>';
            postList.innerHTML += card;
        }

        // 🔑 关键：动态列表图片异步 resolve
        resolveAllImages(postList);

        // 事件委托：点赞 + 评论 + 分享
        if (!postList._bound) {
            postList.addEventListener('click', function(e) {
                var btn = e.target.closest('[data-action]');
                if (!btn) return;
                var pid = parseInt(btn.getAttribute('data-pid'), 10);
                var action = btn.getAttribute('data-action');
                if (action === 'like') toggleLike(pid);
                else if (action === 'share') sharePost(pid);
                else if (action === 'toggle-comment') toggleComments(pid);
                else if (action === 'send-comment') sendComment(pid);
            });
            // 评论输入框按回车直接发送
            postList.addEventListener('keydown', function(e) {
                if (e.key === 'Enter' && e.target.hasAttribute('data-comment-input')) {
                    var pid = parseInt(e.target.getAttribute('data-comment-input'), 10);
                    sendComment(pid);
                }
            });
            postList._bound = true;
        }
    }, function(err) {
        console.error("加载动态失败: " + err.message);
    });
}

// ================= 评论功能 =================

// 展开 / 收起评论区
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

// 加载某条动态的评论
function loadComments(postId) {
    var sql = "SELECT comments.*, users.username, users.nickname FROM comments " +
              "LEFT JOIN users ON comments.user_id = users.uid " +
              "WHERE comments.post_id = ? ORDER BY comments.created_at ASC";
    db.executeSql(sql, [postId], function(res) {
        var list = document.querySelector('[data-comment-list="' + postId + '"]');
        if (!list) return;
        list.innerHTML = "";

        if (res.rows.length === 0) {
            list.innerHTML = "<div class='comment-empty'>还没有评论，来抢沙发~</div>";
            return;
        }

        for (var i = 0; i < res.rows.length; i++) {
            var c = res.rows.item(i);
            var cname = c.nickname || c.username || '匿名';
            list.innerHTML += "<div class='comment-item'><span class='cu'>" + cname + "：</span>" +
                              (c.content || '') + "</div>";
        }
    }, function(err) {
        console.error("加载评论失败: " + err.message);
    });
}

// 发送评论
function sendComment(postId) {
    var input = document.querySelector('[data-comment-input="' + postId + '"]');
    if (!input) return;
    var text = input.value.trim();
    if (!text) return alert("请输入评论内容");

    var userStr = localStorage.getItem('currentUser');
    if (!userStr) return alert("请先登录后再评论！");
    var user = JSON.parse(userStr);

    db.transaction(function(tx) {
        tx.executeSql("INSERT INTO comments (post_id, user_id, content) VALUES (?, ?, ?)",
            [postId, user.uid, text]);
    }, function(err) {
        alert("评论失败: " + err.message);
    }, function() {
        input.value = '';
        loadComments(postId);
        refreshCommentCount(postId);
    });
}

// 刷新评论按钮上的数字
function refreshCommentCount(postId) {
    db.executeSql("SELECT COUNT(*) AS c FROM comments WHERE post_id = ?", [postId], function(res) {
        var n = res.rows.item(0).c;
        var btn = document.querySelector('[data-action="toggle-comment"][data-pid="' + postId + '"]');
        if (btn) btn.innerText = '💬 评论 ' + n;
    }, function() {});
}

// ================= 个人中心与打卡逻辑 =================

// 查看猫咪详情
function openCatDetail(id, name, img, location, personality, count) {
    currentCatId = id;
    var detailImg = document.getElementById('detailCatImg');
    detailImg.style.display = 'block';
    detailImg.onerror = null;

    if (img) {
        resolveImgSrc(img, function(data) {
            detailImg.src = data;
        });
    } else {
        detailImg.style.display = 'none';
    }

    document.getElementById('detailCatName').innerText = name;
    document.getElementById('detailCatInfo').innerHTML = '📍 出没地点：' + (location || '未知') + '<br>😺 性格标签：' + (personality || '无');
    document.getElementById('btnCheckIn').innerText = '投喂打卡 (已打卡 ' + count + ' 次)';

    // 仅管理员可见「编辑 / 删除」
    var isAdmin = false;
    var userStr = localStorage.getItem('currentUser');
    if (userStr) {
        try { isAdmin = JSON.parse(userStr).role === 1; } catch (e) { isAdmin = false; }
    }
    document.getElementById('adminCatActions').style.display = isAdmin ? 'block' : 'none';

    document.getElementById('catDetailModal').style.display = 'flex';
}

// 执行打卡
function doCheckIn() {
    if (!currentCatId) return;

    db.executeSql("UPDATE cats SET checkin_count = checkin_count + 1 WHERE cat_id = ?", [currentCatId], function() {
        navigator.notification.alert("打卡成功！猫咪很喜欢你~", null, "提示");
        document.getElementById('catDetailModal').style.display = 'none';
        loadCats(); // 刷新图鉴列表
    }, function(err) {
        alert("打卡失败: " + err.message);
    });
}

// 我的动态缓存
var myPostCache = [];

// 加载我发布的动态
function loadMyPosts(uid) {
    var sql = "SELECT * FROM posts WHERE user_id = ? ORDER BY created_at DESC";
    db.executeSql(sql, [uid], function(res) {
        var myPostList = document.getElementById('myPostList');
        myPostList.innerHTML = "";
        myPostCache = [];

        if (res.rows.length === 0) {
            myPostList.innerHTML = "<p style='color:#999; font-size:14px;'>你还没有发布过动态</p>";
            return;
        }

        for (var i = 0; i < res.rows.length; i++) {
            var post = res.rows.item(i);
            myPostCache[post.post_id] = post;
            var content = post.content || "分享了图片";
            myPostList.innerHTML +=
                '<div data-post-id="' + post.post_id + '" style="background: #f9f9f9; padding: 10px; border-radius: 8px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center;">' +
                    '<div style="font-size: 14px; color: #333; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">' + content + '</div>' +
                    '<button data-delete-post="' + post.post_id + '" style="background: none; border: none; color: #ff4d4f; margin-left: 10px; cursor: pointer;">删除</button>' +
                '</div>';
        }

        // 事件委托：点击删除按钮
        if (!myPostList._bound) {
            myPostList.addEventListener('click', function(e) {
                var btn = e.target.closest('[data-delete-post]');
                if (btn) {
                    var postId = parseInt(btn.getAttribute('data-delete-post'), 10);
                    deleteMyPost(postId);
                }
            });
            myPostList._bound = true;
        }
    }, function(err) {
        console.error("加载我的动态失败: " + err.message);
    });
}

// 删除我的动态
function deleteMyPost(postId) {
    if (!confirm("确定要删除这条动态吗？")) return;
    db.transaction(function(tx) {
        tx.executeSql("DELETE FROM comments WHERE post_id = ?", [postId]);
        tx.executeSql("DELETE FROM posts WHERE post_id = ?", [postId]);
    }, function(err) {
        alert("删除失败: " + err.message);
    }, function() {
        alert("已删除");
        try {
            var user = JSON.parse(localStorage.getItem('currentUser'));
            if (user) loadMyPosts(user.uid);
        } catch (e) {}
        loadPosts();
    });
}

// 启动时立即应用主题，避免页面先闪一下浅色
applyTheme(localStorage.getItem('theme') || 'light');

// 兜底：若 deviceready 未触发（如浏览器预览），3 秒后也隐藏启动页
setTimeout(function() {
    var s = document.getElementById('splashScreen');
    if (s && s.style.display !== 'none' && !s.classList.contains('hide')) {
        s.classList.add('hide');
        setTimeout(function() { s.style.display = 'none'; }, 600);
    }
}, 3000);