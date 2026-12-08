(function (global) {
  "use strict";

  const TOKEN_KEY = "aicut_access_token";
  const MEDIA_TOKEN_KEY = "aicut_media_token";

  function readMetaApiBase() {
    const el = document.querySelector('meta[name="aicut-api-base"]');
    return el ? String(el.getAttribute("content") || "").trim() : "";
  }

  let _apiBaseUrl = String(
    (global.__AICUT_CONFIG__ && global.__AICUT_CONFIG__.apiBaseUrl) ||
      global.VITE_API_BASE_URL ||
      readMetaApiBase() ||
      ""
  )
    .trim()
    .replace(/\/+$/, "");

  let _configPromise = null;
  let _cachedConfig = null;

  function getApiBaseUrl() {
    return _apiBaseUrl;
  }

  function getToken() {
    try {
      return global.localStorage.getItem(TOKEN_KEY) || "";
    } catch (_) {
      return "";
    }
  }

  function setToken(token) {
    try {
      if (token) {
        global.localStorage.setItem(TOKEN_KEY, String(token));
      } else {
        global.localStorage.removeItem(TOKEN_KEY);
      }
    } catch (_) {}
  }

  function getMediaToken() {
    try {
      return global.localStorage.getItem(MEDIA_TOKEN_KEY) || "";
    } catch (_) {
      return "";
    }
  }

  function setMediaToken(token) {
    try {
      if (token) {
        global.localStorage.setItem(MEDIA_TOKEN_KEY, String(token));
      } else {
        global.localStorage.removeItem(MEDIA_TOKEN_KEY);
      }
    } catch (_) {}
  }

  function resolveUrl(path) {
    const raw = String(path || "");
    if (!raw) return _apiBaseUrl || "/";
    if (/^https?:\/\//i.test(raw)) return raw;
    const normPath = raw.startsWith("/") ? raw : "/" + raw;
    let out = _apiBaseUrl ? `${_apiBaseUrl}${normPath}` : raw;
    const isProtectedMedia = /^\/api\/(media\/proxy\/|jobs\/[^/]+\/(video|thumbnail|raw\/|subtitles\.srt|timeline\.fcpxml|report\.json))/.test(normPath);
    if (_apiBaseUrl && isProtectedMedia && !/[?&]mtok=/.test(out)) {
      const mtok = getMediaToken();
      if (mtok) {
        out += `${out.includes("?") ? "&" : "?"}mtok=${encodeURIComponent(mtok)}`;
      }
    }
    return out;
  }

  async function loadConfig(force) {
    if (_cachedConfig && !force) return _cachedConfig;
    if (_configPromise && !force) return _configPromise;
    _configPromise = (async () => {
      try {
        const res = await global.fetch(resolveUrl("/api/config"), {
          credentials: "include",
        });
        if (!res.ok) return _cachedConfig || { api_base_url: _apiBaseUrl, tiers: {} };
        const data = await res.json();
        _cachedConfig = data || {};
        if (!_apiBaseUrl && data && data.api_base_url) {
          _apiBaseUrl = String(data.api_base_url).trim().replace(/\/+$/, "");
        }
        return _cachedConfig;
      } catch (_) {
        return _cachedConfig || { api_base_url: _apiBaseUrl, tiers: {} };
      }
    })();
    return _configPromise;
  }

  async function apiFetch(path, options) {
    await loadConfig(false);
    const opts = Object.assign({}, options || {});
    const headers = new Headers(opts.headers || {});
    const tok = getToken();
    if (tok && !headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${tok}`);
    }
    opts.headers = headers;
    if (!opts.credentials) {
      opts.credentials = "include";
    }
    const res = await global.fetch(resolveUrl(path), opts);
    return res;
  }

  async function apiJson(path, options) {
    const opts = Object.assign({}, options || {});
    const headers = new Headers(opts.headers || {});
    if (opts.body && typeof opts.body === "string" && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    opts.headers = headers;
    const res = await apiFetch(path, opts);
    let data = {};
    try {
      data = await res.json();
    } catch (_) {
      data = {};
    }
    if (!res.ok) {
      const err = new Error(data.detail || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function getCurrentUser() {
    try {
      const res = await apiFetch("/api/auth/session", { method: "GET" });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || !data.authenticated || !data.user) {
        setToken("");
        setMediaToken("");
        return null;
      }
      if (data.media_token) setMediaToken(data.media_token);
      return data.user;
    } catch (_) {
      return null;
    }
  }

  async function login({ email, password }) {
    const data = await apiJson("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    if (data && data.access_token) setToken(data.access_token);
    if (data && data.media_token) setMediaToken(data.media_token);
    return data;
  }

  async function signup({ email, password, fullName }) {
    const data = await apiJson("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        email,
        password,
        full_name: fullName || "",
      }),
    });
    if (data && data.access_token) setToken(data.access_token);
    if (data && data.media_token) setMediaToken(data.media_token);
    return data;
  }

  async function logout() {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } finally {
      setToken("");
      setMediaToken("");
    }
  }

  function _isSameOriginUrl(urlStr) {
    try {
      const parsed = new URL(urlStr, global.location.href);
      return parsed.origin === global.location.origin || (_apiBaseUrl && urlStr.startsWith(_apiBaseUrl));
    } catch (_) {
      return true;
    }
  }

  async function uploadFilesViaPresignedUrls({
    files,
    title,
    styleKey,
    aspectRatio,
    customPrompt,
    onProgress,
  }) {
    const fileList = Array.from(files || []);
    if (!fileList.length) {
      throw new Error("Please select at least one video file to upload.");
    }

    if (typeof onProgress === "function") onProgress("Requesting signed upload slot...", 8);
    const presign = await apiJson("/api/storage/presign-upload", {
      method: "POST",
      body: JSON.stringify({
        title: title || fileList[0].name.replace(/\.[^/.]+$/, "") || "AiCUT Project",
        style_key: styleKey || "auto",
        aspect_ratio: aspectRatio || "9:16",
        custom_prompt: customPrompt || "",
        clips: fileList.map((f) => ({
          filename: f.name,
          mime_type: f.type || "video/mp4",
          file_size_bytes: f.size,
        })),
      }),
    });

    const uploads = presign.uploads || [];
    for (let i = 0; i < uploads.length; i += 1) {
      const slot = uploads[i];
      const file = fileList[slot.clip_index] || fileList[i];
      const putUrl = resolveUrl(slot.put_url);
      const headers = Object.assign({}, slot.headers || {});
      if (!headers["Content-Type"]) {
        headers["Content-Type"] = file.type || "application/octet-stream";
      }
      if (typeof onProgress === "function") {
        onProgress(`Uploading clip ${i + 1}/${uploads.length} (${file.name})...`, 15 + Math.round(((i + 0.5) / uploads.length) * 55));
      }
      const sameOrigin = _isSameOriginUrl(putUrl);
      const putOpts = {
        method: "PUT",
        headers,
        body: file,
      };
      if (sameOrigin) {
        putOpts.credentials = "include";
        const tok = getToken();
        if (tok) putOpts.headers["Authorization"] = `Bearer ${tok}`;
      }
      const putRes = await global.fetch(putUrl, putOpts);
      if (!putRes.ok) {
        let msg = `Direct upload failed (${putRes.status})`;
        try {
          const errJson = await putRes.json();
          if (errJson && errJson.detail) msg = errJson.detail;
        } catch (_) {}
        throw new Error(msg);
      }
    }

    if (typeof onProgress === "function") onProgress("Validating streams & initializing Studio...", 80);
    const completed = await apiJson(`/api/projects/${encodeURIComponent(presign.project_id)}/complete-upload`, {
      method: "POST",
      body: JSON.stringify({
        title: title || fileList[0].name.replace(/\.[^/.]+$/, "") || "AiCUT Project",
        style_key: styleKey || "auto",
        aspect_ratio: aspectRatio || "9:16",
        custom_prompt: customPrompt || "",
      }),
    });
    if (typeof onProgress === "function") onProgress("Ready in Studio!", 100);
    return completed;
  }

  global.AiCUTApi = {
    getApiBaseUrl,
    resolveUrl,
    getToken,
    setToken,
    getMediaToken,
    setMediaToken,
    loadConfig,
    apiFetch,
    apiJson,
    getCurrentUser,
    login,
    signup,
    logout,
    uploadFilesViaPresignedUrls,
  };
})(window);
