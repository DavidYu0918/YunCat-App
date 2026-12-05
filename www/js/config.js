/**
 * 服务器地址配置
 * 局域网演示时改成电脑 IP；也可以在 App「我的 → 服务器设置」里直接改，不用重新打包
 */
var API_BASE = localStorage.getItem('apiBase') || 'http://10.145.161.15:3000';

function setApiBase(url) {
    url = (url || '').trim().replace(/\/+$/, '');
    if (!url) return;
    API_BASE = url;
    localStorage.setItem('apiBase', url);
}
