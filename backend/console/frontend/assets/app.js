(function (global) {
  const API = "";
  const TOKEN_KEY = "xiaoyu.console.token";
  const STAGE_URL_KEY = "xiaoyu.console.stage";

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
  }
  function setToken(t) {
    try {
      if (t) localStorage.setItem(TOKEN_KEY, t);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) {}
  }
  function requireAuth() {
    if (!getToken()) {
      location.href = "/";
      return false;
    }
    return true;
  }
  async function api(path, opts) {
    opts = opts || {};
    const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    const token = getToken();
    if (token) headers.Authorization = "Bearer " + token;
    const res = await fetch(API + path, Object.assign({}, opts, { headers: headers }));
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (res.status === 401) {
      setToken("");
      if (location.pathname !== "/" && !location.pathname.endsWith("/index.html")) {
        location.href = "/";
      }
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || ("请求失败 " + res.status));
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }
  function $(id) { return document.getElementById(id); }
  function setMsg(el, text, kind) {
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (kind ? " " + kind : "");
  }
  async function loadStageURL() {
    try {
      const h = await api("/api/health");
      if (h && h.stage_url) {
        try { localStorage.setItem(STAGE_URL_KEY, h.stage_url); } catch (e) {}
        return h.stage_url;
      }
    } catch (e) {}
    try { return localStorage.getItem(STAGE_URL_KEY) || "/stage"; }
    catch (e) { return "/stage"; }
  }
  function resolveURL(u) {
    try { return new URL(u, location.origin).href; }
    catch (e) { return u; }
  }
  /** 进入直播台：同源 localStorage 已有登录态，不把 token 写进 URL */
  function openStage(stageURL) {
    const abs = resolveURL(stageURL || "/stage");
    const u = new URL(abs);
    u.searchParams.delete("token");
    location.href = u.pathname + u.search + u.hash;
  }
  function afterLoginRedirect(nextURL) {
    if (nextURL) {
      try {
        const u = new URL(nextURL, location.origin);
        if (u.hostname === location.hostname || u.hostname === "127.0.0.1" || u.hostname === "localhost") {
          u.searchParams.delete("token");
          // 优先走相对路径，避免跨端口把整段 URL 带回
          location.href = u.pathname + u.search + u.hash || "/dashboard";
          return;
        }
      } catch (e) {}
    }
    location.href = "/dashboard";
  }

  global.XYConsole = {
    getToken: getToken,
    setToken: setToken,
    requireAuth: requireAuth,
    api: api,
    $: $,
    setMsg: setMsg,
    loadStageURL: loadStageURL,
    openStage: openStage,
    afterLoginRedirect: afterLoginRedirect
  };
})(window);
