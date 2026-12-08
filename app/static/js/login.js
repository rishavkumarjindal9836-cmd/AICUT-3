(function () {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const rawNext = params.get("next") || "/projects";
  const safeNext = rawNext.startsWith("/") ? rawNext : "/projects";
  const initialMode = params.get("mode") === "signup" ? "signup" : "login";

  let mode = initialMode;
  let googleEnabled = false;

  const tabSignin = document.getElementById("tabSignin");
  const tabSignup = document.getElementById("tabSignup");
  const fullNameWrap = document.getElementById("fullNameWrap");
  const fullNameInput = document.getElementById("fullNameInput");
  const emailInput = document.getElementById("emailInput");
  const passwordInput = document.getElementById("passwordInput");
  const authHeading = document.getElementById("authHeading");
  const authSubmitBtn = document.getElementById("authSubmitBtn");
  const authError = document.getElementById("authError");
  const authForm = document.getElementById("authForm");
  const googleOAuthBtn = document.getElementById("googleOAuthBtn");
  const googleOAuthText = document.getElementById("googleOAuthText");

  function setError(msg) {
    if (!msg) {
      authError.textContent = "";
      authError.classList.add("hidden");
    } else {
      authError.textContent = msg;
      authError.classList.remove("hidden");
    }
  }

  function applyMode(nextMode) {
    mode = nextMode === "signup" ? "signup" : "login";
    const isSignup = mode === "signup";
    tabSignin.classList.toggle("is-active", !isSignup);
    tabSignup.classList.toggle("is-active", isSignup);
    tabSignin.setAttribute("aria-selected", String(!isSignup));
    tabSignup.setAttribute("aria-selected", String(isSignup));
    fullNameWrap.classList.toggle("hidden", !isSignup);
    passwordInput.setAttribute("autocomplete", isSignup ? "new-password" : "current-password");
    authHeading.textContent = isSignup ? "Create your AiCUT Workspace" : "Sign in to AiCUT Studio";
    authSubmitBtn.textContent = isSignup ? "Create Free Account" : "Sign In to Workspace";
    setError("");
  }

  tabSignin.addEventListener("click", () => applyMode("login"));
  tabSignup.addEventListener("click", () => applyMode("signup"));
  applyMode(initialMode);

  (async function init() {
    if (window.location.hash && window.location.hash.includes("oauth_token=")) {
      const hashParams = new URLSearchParams(window.location.hash.slice(1));
      const oauthTok = hashParams.get("oauth_token") || "";
      const mediaTok = hashParams.get("media_token") || "";
      const hashNext = hashParams.get("next") || safeNext;
      if (oauthTok) {
        window.AiCUTApi.setToken(oauthTok);
        if (mediaTok && window.AiCUTApi.setMediaToken) {
          window.AiCUTApi.setMediaToken(mediaTok);
        }
        try {
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
        } catch (_) {}
        const verified = await window.AiCUTApi.getCurrentUser();
        if (verified && verified.id) {
          window.location.href = hashNext.startsWith("/") ? hashNext : safeNext;
          return;
        }
      }
    }
    const cfg = await window.AiCUTApi.loadConfig(true);
    googleEnabled = Boolean(cfg && cfg.google_oauth_enabled);
    if (!googleEnabled && googleOAuthText) {
      googleOAuthText.textContent = "Continue with Google (Configure OAuth Env)";
    }
    const me = await window.AiCUTApi.getCurrentUser();
    if (me && me.id) {
      window.location.href = safeNext;
    }
  })();

  authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    setError("");
    const email = (emailInput.value || "").trim();
    const password = passwordInput.value || "";
    const fullName = (fullNameInput.value || "").trim();

    if (!email || !password) {
      setError("Please enter both email and password.");
      return;
    }

    authSubmitBtn.disabled = true;
    const prevLabel = authSubmitBtn.textContent;
    authSubmitBtn.textContent = mode === "signup" ? "Creating Workspace..." : "Signing In...";
    try {
      if (mode === "signup") {
        await window.AiCUTApi.signup({ email, password, fullName });
      } else {
        await window.AiCUTApi.login({ email, password });
      }
      window.location.href = safeNext;
    } catch (err) {
      setError(err.message || "Authentication failed. Please check your credentials.");
      authSubmitBtn.disabled = false;
      authSubmitBtn.textContent = prevLabel;
    }
  });

  googleOAuthBtn.addEventListener("click", () => {
    if (!googleEnabled) {
      setError("Google OAuth is ready to enable: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in your .env file.");
      return;
    }
    const url = window.AiCUTApi.resolveUrl(`/api/auth/google?next=${encodeURIComponent(safeNext)}`);
    window.location.href = url;
  });
})();
