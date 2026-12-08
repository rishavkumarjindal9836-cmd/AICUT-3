export const PREVIEW_LUT_PRESETS = {
  clean: { css: "brightness(1.01) contrast(1.04) saturate(1.04)", tint: "none", label: "Clean Natural" },
  skin_soft: { css: "brightness(1.03) contrast(0.99) saturate(1.06) sepia(0.06)", tint: "rgba(255,215,180,0.05)", label: "Skin Soft" },
  vibrant: { css: "brightness(1.02) contrast(1.13) saturate(1.24)", tint: "none", label: "Vibrant Pop" },
  warm_film: { css: "brightness(1.01) contrast(1.15) saturate(1.10) sepia(0.16)", tint: "rgba(255,168,90,0.08)", label: "Warm Film" },
  warm_kodak: { css: "brightness(1.02) contrast(1.10) saturate(1.12) sepia(0.20)", tint: "rgba(255,185,105,0.09)", label: "Warm Kodak" },
  vintage_wash: { css: "brightness(1.04) contrast(0.93) saturate(0.88) sepia(0.22)", tint: "rgba(245,215,175,0.10)", label: "Vintage Wash" },
  moody: { css: "brightness(0.97) contrast(1.18) saturate(0.94)", tint: "rgba(18,28,55,0.12)", label: "Moody Cinema" },
  luxury_dark: { css: "brightness(0.94) contrast(1.24) saturate(0.80)", tint: "rgba(12,10,20,0.14)", label: "Luxury Dark" },
  teal_cinema: { css: "brightness(0.98) contrast(1.18) saturate(0.95) hue-rotate(-7deg)", tint: "rgba(14,115,130,0.09)", label: "Teal & Orange" },
  mono_noir: { css: "grayscale(1) contrast(1.22) brightness(0.97)", tint: "none", label: "Mono Noir" },
};

const ASPECT_DIMS = {
  "9:16": [1080, 1920],
  "16:9": [1920, 1080],
  "1:1": [1080, 1080],
  "4:5": [1080, 1350],
};

function evalEasing(u, kind) {
  const x = Math.max(0, Math.min(1, u));
  if (kind === "ease_out") return 1 - Math.pow(1 - x, 3);
  if (kind === "spring") {
    if (x >= 1) return 1;
    return Math.min(1.04, 1 - Math.exp(-6.2 * x) * Math.cos(8.5 * x));
  }
  if (kind === "ease_in_out") return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
  return x;
}

export function buildCssFilterFromEDL(edl) {
  if (!edl) return { filter: "none", tint: "none" };
  const presetKey = edl.color_preset || "clean";
  const preset = PREVIEW_LUT_PRESETS[presetKey] || PREVIEW_LUT_PRESETS.clean;
  const adj = edl.color_adjust || {};
  const b = 1 + Number(adj.brightness ?? 0);
  const c = Number(adj.contrast ?? 1.05);
  const s = Number(adj.saturation ?? 1.05);

  if (presetKey === "mono_noir") {
    return {
      filter: `grayscale(1) brightness(${b.toFixed(2)}) contrast(${c.toFixed(2)})`,
      tint: preset.tint,
    };
  }
  const warmSepia = presetKey === "warm_film" ? 0.14 : presetKey === "warm_kodak" ? 0.18 : presetKey === "vintage_wash" ? 0.20 : 0;
  const hue = presetKey === "teal_cinema" ? -7 : 0;
  const extras = [
    `brightness(${b.toFixed(2)})`,
    `contrast(${c.toFixed(2)})`,
    `saturate(${s.toFixed(2)})`,
  ];
  if (warmSepia > 0) extras.push(`sepia(${warmSepia})`);
  if (hue !== 0) extras.push(`hue-rotate(${hue}deg)`);
  return { filter: extras.join(" "), tint: preset.tint };
}

export function applyLiveCustomizerPatch(edl, patch = {}) {
  if (!edl) return edl;
  const next = edl;

  if (patch.aspect_ratio && ASPECT_DIMS[patch.aspect_ratio]) {
    next.aspect_ratio = patch.aspect_ratio;
    const [tw, th] = ASPECT_DIMS[patch.aspect_ratio];
    next.target_width = tw;
    next.target_height = th;
  }

  if (patch.caption_preset !== undefined) {
    const cp = String(patch.caption_preset);
    if (cp === "none") {
      next.captions_mode = "none";
    } else if (cp === "karaoke_bold") {
      next.captions_mode = "karaoke_bold";
      next.caption_theme = "gold_pop";
      next.caption_word_pace = "single_punch";
      next.caption_position = "bottom";
    } else if (cp === "subtle_minimal") {
      next.captions_mode = "subtle_minimal";
      next.caption_theme = "soft_vlog";
      next.caption_word_pace = "phrase";
      next.caption_position = "bottom";
    } else if (cp === "clean_wide") {
      next.captions_mode = "clean_wide";
      next.caption_theme = "editorial_crimson";
      next.caption_word_pace = "phrase";
      next.caption_position = "bottom";
    } else if (cp === "kinetic_pop") {
      next.captions_mode = "karaoke_bold";
      next.caption_theme = "coral_punch";
      next.caption_word_pace = "duo_kinetic";
      next.caption_position = "center";
    }
  }

  if (patch.captions_mode !== undefined) next.captions_mode = patch.captions_mode;
  if (patch.caption_theme !== undefined) next.caption_theme = patch.caption_theme;
  if (patch.caption_position !== undefined) next.caption_position = patch.caption_position;

  if (patch.color_preset && PREVIEW_LUT_PRESETS[patch.color_preset]) {
    next.color_preset = patch.color_preset;
    const lutMap = {
      clean: { brightness: 0.01, contrast: 1.04, saturation: 1.04 },
      skin_soft: { brightness: 0.02, contrast: 0.99, saturation: 1.05 },
      vibrant: { brightness: 0.02, contrast: 1.13, saturation: 1.24 },
      warm_film: { brightness: 0.01, contrast: 1.15, saturation: 1.10 },
      warm_kodak: { brightness: 0.02, contrast: 1.09, saturation: 1.12 },
      vintage_wash: { brightness: 0.02, contrast: 0.93, saturation: 0.88 },
      moody: { brightness: -0.02, contrast: 1.18, saturation: 0.94 },
      luxury_dark: { brightness: -0.04, contrast: 1.24, saturation: 0.80 },
      teal_cinema: { brightness: -0.02, contrast: 1.18, saturation: 0.94 },
      mono_noir: { brightness: -0.02, contrast: 1.22, saturation: 0.0 },
    };
    next.color_adjust = lutMap[patch.color_preset] || next.color_adjust;
  }

  if (patch.zoom_intensity !== undefined) {
    const zi = String(patch.zoom_intensity);
    next.zoom_intensity = zi;
    (next.segments || []).forEach((s, i) => {
      if (zi === "off") {
        s.zoom_factor = 1.0;
        s.motion_pan = false;
        s.keyframes = [{ t: 0, zoom: 1.0, cx: 0.5, cy: 0.5, easing: "linear" }];
      } else if (zi === "subtle") {
        s.zoom_factor = 1.05;
        s.motion_pan = true;
        s.keyframes = [
          { t: 0, zoom: 1.0, cx: 0.5, cy: 0.5, easing: "ease_in_out" },
          { t: 1, zoom: 1.05, cx: 0.5, cy: 0.49, easing: "ease_in_out" },
        ];
      } else if (zi === "punchy") {
        s.zoom_factor = i % 2 === 0 ? 1.16 : 1.08;
        s.motion_pan = false;
        s.keyframes = [
          { t: 0, zoom: 1.0, cx: 0.5, cy: 0.5, easing: "ease_out" },
          { t: 0.28, zoom: s.zoom_factor, cx: 0.5, cy: 0.47, easing: "spring" },
        ];
      } else {
        s.zoom_factor = i % 2 === 0 ? 1.10 : 1.04;
        s.keyframes = [
          { t: 0, zoom: 1.0, cx: 0.5, cy: 0.5, easing: "ease_out" },
          { t: 0.35, zoom: s.zoom_factor, cx: 0.5, cy: 0.48, easing: "ease_out" },
        ];
      }
    });
  }

  if (patch.transition !== undefined) next.transition = patch.transition;
  if (patch.film_grain !== undefined) next.film_grain = Boolean(patch.film_grain);

  return next;
}

export class AiCUTLivePreviewEngine {
  /**
   * Hardware-composited live EDL player over a single cached 540p H.264 proxy stream.
   * Evaluates virtual cuts, keyframes, LUT filters, transitions & word-level captions at 60fps
   * with zero server calls when switching styles or tweaking parameters.
   */
  constructor({
    viewportEl,
    videoEl,
    overlayRootEl = null,
    captionEl = null,
    hookEl = null,
    progressFillEl = null,
    tintEl = null,
    grainEl = null,
    fxEl = null,
    badgeEl = null,
    onTimeUpdate = null,
    proxyUrlResolver = null,
  }) {
    this.viewportEl = viewportEl;
    this.videoEl = videoEl;
    this.overlayRootEl = overlayRootEl;
    this.captionEl = captionEl;
    this.hookEl = hookEl;
    this.progressFillEl = progressFillEl;
    this.tintEl = tintEl;
    this.grainEl = grainEl;
    this.fxEl = fxEl;
    this.badgeEl = badgeEl;
    this.onTimeUpdate = onTimeUpdate;
    this.proxyUrlResolver = proxyUrlResolver;

    this.edl = null;
    this.windows = [];
    this.totalOutDur = 0;
    this.active = false;
    this.currentWinIdx = 0;
    this.userSpeed = 1.0;
    this.loopPreview = true;
    this._rafId = 0;
    this._lastCaptionKey = "";
    this._lastSegId = "";
    this._seekGuardAt = 0;
  }

  _resolveProxyUrl(clipIndex = 0) {
    if (this.proxyUrlResolver) return this.proxyUrlResolver(clipIndex, this.edl);
    const clips = this.edl?.clips || [];
    const hit = clips.find((c) => Number(c.clip_index) === Number(clipIndex)) || clips[0];
    let rawUrl = "";
    if (hit?.proxy_url) rawUrl = hit.proxy_url;
    else if (hit?.sha256) rawUrl = `/api/media/proxy/${hit.sha256}`;
    else if (this.edl?.project_id) rawUrl = `/api/jobs/${encodeURIComponent(this.edl.project_id)}/raw/${clipIndex}?proxy=1`;
    return rawUrl && typeof window !== "undefined" && window.AiCUTApi
      ? window.AiCUTApi.resolveUrl(rawUrl)
      : rawUrl;
  }

  _rebuildWindows() {
    const segs = (this.edl?.segments || []).filter((s) => s && s.enabled !== false && Number(s.end) > Number(s.start) + 0.15);
    const wins = [];
    let cursor = 0;
    segs.forEach((seg, i) => {
      const spd = Math.max(0.5, Math.min(2.2, Number(seg.speed_factor || 1.0)));
      const srcStart = Math.max(0, Number(seg.start || 0));
      const srcEnd = Math.max(srcStart + 0.25, Number(seg.end || srcStart + 0.5));
      const dur = (srcEnd - srcStart) / spd;
      wins.push({
        idx: i,
        seg,
        clipIndex: Number(seg.clip_index || 0),
        srcStart,
        srcEnd,
        spd,
        outStart: cursor,
        outEnd: cursor + dur,
      });
      cursor += dur;
    });
    this.windows = wins;
    this.totalOutDur = Math.max(0.1, cursor);
    return wins;
  }

  _applyVisualLook() {
    if (!this.edl || !this.videoEl) return;
    const ar = this.edl.aspect_ratio || "9:16";
    if (this.viewportEl) {
      this.viewportEl.dataset.aspect = ar;
      this.viewportEl.dataset.framing = this.edl.framing_mode || "smart_fill";
    }
    const { filter, tint } = buildCssFilterFromEDL(this.edl);
    this.videoEl.style.filter = filter;
    if (this.tintEl) {
      this.tintEl.style.background = tint === "none" ? "transparent" : tint;
    }
    if (this.grainEl) {
      this.grainEl.classList.toggle("active", Boolean(this.edl.film_grain));
    }
    if (this.badgeEl) {
      const shortNames = {
        high_retention: "High-Retention",
        clean_docu: "Clean Docu",
        cinematic_look: "Cinematic",
        fast_dynamic: "Fast Dynamic",
      };
      const label = shortNames[this.edl.variant_id] || this.edl.variant_label || this.edl.style_key || "Live Preview";
      this.badgeEl.textContent = `${label} · ${ar}`;
    }
    this._lastCaptionKey = "";
  }

  setActive(isActive) {
    this.active = Boolean(isActive);
    if (this.overlayRootEl) {
      this.overlayRootEl.classList.toggle("hidden", !this.active);
    }
    if (!this.active) {
      if (this._rafId) cancelAnimationFrame(this._rafId);
      this._rafId = 0;
      if (this.videoEl) {
        this.videoEl.style.transform = "";
      }
      if (this.captionEl) this.captionEl.innerHTML = "";
      if (this.hookEl) this.hookEl.classList.add("hidden");
      return;
    }
    this._startLoop();
  }

  setEDL(edl, { autoplay = false, resetTime = false } = {}) {
    if (!edl) return;
    this.edl = edl;
    this.active = true;
    this._rebuildWindows();
    this._applyVisualLook();
    if (this.overlayRootEl) this.overlayRootEl.classList.remove("hidden");

    const firstWin = this.windows[0];
    if (firstWin && this.videoEl) {
      const targetUrl = this._resolveProxyUrl(firstWin.clipIndex);
      if (targetUrl && !this.videoEl.currentSrc?.endsWith(targetUrl) && !this.videoEl.getAttribute("data-proxy-url")?.endsWith(targetUrl)) {
        this.videoEl.setAttribute("data-proxy-url", targetUrl);
        this.videoEl.src = targetUrl;
        this.videoEl.load();
      }
      if (resetTime || this.videoEl.currentTime < firstWin.srcStart || this.videoEl.currentTime > this.windows[this.windows.length - 1].srcEnd) {
        this.currentWinIdx = 0;
        this._seekSafe(firstWin.srcStart);
      }
      if (autoplay) {
        this.videoEl.play().catch(() => {});
      }
    }
    this._startLoop();
    this.renderFrameNow();
  }

  refreshStylesOnly(edl) {
    if (!edl) return;
    this.edl = edl;
    this._rebuildWindows();
    this._applyVisualLook();
    this.renderFrameNow();
  }

  seekToOutputTime(outSec) {
    if (!this.windows.length || !this.videoEl) return;
    const t = Math.max(0, Math.min(this.totalOutDur, Number(outSec) || 0));
    const win = this.windows.find((w) => t >= w.outStart && t <= w.outEnd) || this.windows[this.windows.length - 1];
    this.currentWinIdx = win.idx;
    const targetSrc = this._resolveProxyUrl(win.clipIndex);
    if (targetSrc && this.videoEl.getAttribute("data-proxy-url") !== targetSrc) {
      this.videoEl.setAttribute("data-proxy-url", targetSrc);
      this.videoEl.src = targetSrc;
      this.videoEl.load();
    }
    const localSrc = win.srcStart + (t - win.outStart) * win.spd;
    this._seekSafe(Math.min(win.srcEnd, Math.max(win.srcStart, localSrc)));
    this.renderFrameNow();
  }

  _seekSafe(srcSec) {
    if (!this.videoEl || !Number.isFinite(srcSec)) return;
    this._seekGuardAt = performance.now();
    try {
      this.videoEl.currentTime = Math.max(0, srcSec);
    } catch {}
  }

  _triggerTransitionPulse(transitionKey) {
    if (!this.fxEl || !transitionKey || transitionKey === "hard_cut") return;
    this.fxEl.className = `lp-transition-fx fx-${transitionKey}`;
    void this.fxEl.offsetWidth;
    this.fxEl.classList.add("run");
  }

  _computeSegmentZoom(seg, localNorm) {
    const intensity = String(this.edl?.zoom_intensity || "medium");
    if (intensity === "off") return { scale: 1.0, tx: 0, ty: 0 };

    const kfs = Array.isArray(seg.keyframes) && seg.keyframes.length ? seg.keyframes : null;
    let rawZ = Number(seg.zoom_factor || 1.0);
    let cx = Number(seg.crop_cx ?? 0.5);
    let cy = 0.5;

    if (kfs && kfs.length >= 2) {
      let a = kfs[0];
      let b = kfs[kfs.length - 1];
      for (let i = 0; i < kfs.length - 1; i++) {
        if (localNorm >= kfs[i].t && localNorm <= kfs[i + 1].t) {
          a = kfs[i];
          b = kfs[i + 1];
          break;
        }
      }
      const span = Math.max(0.001, Number(b.t) - Number(a.t));
      const u = evalEasing((localNorm - Number(a.t)) / span, b.easing || "ease_out");
      rawZ = Number(a.zoom || 1) + (Number(b.zoom || 1) - Number(a.zoom || 1)) * u;
      cx = Number(a.cx ?? 0.5) + (Number(b.cx ?? 0.5) - Number(a.cx ?? 0.5)) * u;
      cy = Number(a.cy ?? 0.5) + (Number(b.cy ?? 0.5) - Number(a.cy ?? 0.5)) * u;
    } else if (seg.motion_pan) {
      rawZ = 1.0 + 0.05 * evalEasing(localNorm, "ease_in_out");
    }

    const mult = intensity === "subtle" ? 0.55 : intensity === "punchy" ? 1.25 : 1.0;
    const scale = Math.max(1.0, Math.min(1.45, 1.0 + (rawZ - 1.0) * mult));
    const tx = (0.5 - cx) * (scale - 1) * 45;
    const ty = (0.5 - cy) * (scale - 1) * 45;
    return { scale, tx, ty };
  }

  _synthesizeWords(seg) {
    if (Array.isArray(seg.words) && seg.words.length) return seg.words;
    const txt = String(seg.text || "").trim();
    if (!txt) return [];
    const parts = txt.split(/\s+/).filter(Boolean);
    const span = Math.max(0.25, Number(seg.end) - Number(seg.start));
    const step = span / Math.max(1, parts.length);
    return parts.map((w, i) => ({
      word: w,
      start: Number(seg.start) + i * step,
      end: Number(seg.start) + (i + 1) * step,
    }));
  }

  _renderCaptions(win, srcTime) {
    if (!this.captionEl || !this.edl) return;
    const mode = this.edl.captions_mode || "karaoke_bold";
    if (mode === "none") {
      if (this._lastCaptionKey !== "none") {
        this.captionEl.innerHTML = "";
        this._lastCaptionKey = "none";
      }
      return;
    }

    const words = this._synthesizeWords(win.seg);
    if (!words.length) {
      if (this._lastCaptionKey !== "empty") {
        this.captionEl.innerHTML = "";
        this._lastCaptionKey = "empty";
      }
      return;
    }

    const pace = this.edl.caption_word_pace || "duo_kinetic";
    const groupSize =
      mode === "clean_wide" || mode === "subtle_minimal"
        ? 5
        : pace === "single_punch"
          ? 2
          : pace === "phrase"
            ? 4
            : 3;

    let activeIdx = words.findIndex((w) => srcTime >= w.start - 0.04 && srcTime <= w.end + 0.08);
    if (activeIdx < 0) {
      activeIdx = words.reduce((acc, w, i) => (w.start <= srcTime ? i : acc), 0);
    }

    const gIdx = Math.floor(activeIdx / groupSize);
    const group = words.slice(gIdx * groupSize, (gIdx + 1) * groupSize);
    const pos = this.edl.caption_position || "bottom";
    const theme = this.edl.caption_theme || "gold_pop";
    const font = this.edl.caption_font || "poppins_bold";
    const activeRelIdx = activeIdx - gIdx * groupSize;
    const cacheKey = `${mode}|${pos}|${theme}|${font}|${gIdx}|${activeRelIdx}|${group.map((w) => w.word).join("_")}`;
    if (cacheKey === this._lastCaptionKey) return;
    this._lastCaptionKey = cacheKey;

    this.captionEl.dataset.mode = mode;
    this.captionEl.dataset.pos = pos;
    this.captionEl.dataset.theme = theme;
    this.captionEl.dataset.font = font;

    const isUpper = mode === "karaoke_bold" || mode === "clean_wide";
    this.captionEl.innerHTML = `<div class="lp-cap-line">${group
      .map((tok, i) => {
        const txt = isUpper ? String(tok.word).toUpperCase() : String(tok.word);
        return `<span class="lp-word${i === activeRelIdx ? " lit" : ""}">${txt.replace(/</g, "&lt;")}</span>`;
      })
      .join(" ")}</div>`;
  }

  renderFrameNow() {
    if (!this.active || !this.edl || !this.videoEl || !this.windows.length) return;
    const v = this.videoEl;
    let win = this.windows[this.currentWinIdx] || this.windows[0];
    const now = performance.now();
    const tSrc = Number(v.currentTime || 0);

    // Handle reaching end of active virtual cut -> seamlessly step to next EDL segment
    if (!v.paused && now - this._seekGuardAt > 120) {
      if (tSrc >= win.srcEnd - 0.045 || tSrc < win.srcStart - 0.35) {
        let nxtIdx = this.currentWinIdx + 1;
        if (nxtIdx >= this.windows.length) {
          if (this.loopPreview) {
            nxtIdx = 0;
          } else {
            v.pause();
            nxtIdx = this.windows.length - 1;
          }
        }
        const nextWin = this.windows[nxtIdx];
        if (nextWin) {
          if (nextWin.idx !== win.idx) {
            this._triggerTransitionPulse(this.edl.transition || "hard_cut");
          }
          this.currentWinIdx = nxtIdx;
          win = nextWin;
          const targetUrl = this._resolveProxyUrl(win.clipIndex);
          if (targetUrl && this.videoEl.getAttribute("data-proxy-url") !== targetUrl) {
            this.videoEl.setAttribute("data-proxy-url", targetUrl);
            this.videoEl.src = targetUrl;
            this.videoEl.load();
            v.play().catch(() => {});
          }
          this._seekSafe(win.srcStart);
        }
      }
    } else if (v.paused) {
      const matched = this.windows.find((w) => tSrc >= w.srcStart && tSrc <= w.srcEnd);
      if (matched) {
        win = matched;
        this.currentWinIdx = matched.idx;
      }
    }

    const clampedSrc = Math.min(win.srcEnd, Math.max(win.srcStart, Number(v.currentTime || win.srcStart)));
    const localNorm = Math.max(0, Math.min(1, (clampedSrc - win.srcStart) / Math.max(0.15, win.srcEnd - win.srcStart)));
    const outTime = win.outStart + (clampedSrc - win.srcStart) / win.spd;

    // 1. Speed & audio per segment (keeps playback rate smooth & J/L overlap feel intact)
    const desiredRate = Math.max(0.5, Math.min(3.5, win.spd * this.userSpeed));
    if (Math.abs(v.playbackRate - desiredRate) > 0.04) {
      v.playbackRate = desiredRate;
    }
    if (this.videoEl?.dataset?.userMuted !== "true") {
      v.muted = Boolean(win.seg.muted);
    }

    // 2. GPU Keyframe Transform (Zoom + Ken Burns Pan)
    const { scale, tx, ty } = this._computeSegmentZoom(win.seg, localNorm);
    v.style.transform = `translate3d(${tx.toFixed(2)}%, ${ty.toFixed(2)}%, 0) scale(${scale.toFixed(3)})`;

    // 3. Top Progress Bar & Hook Banner
    if (this.progressFillEl) {
      const showBar = Boolean(this.edl.progress_bar);
      this.progressFillEl.parentElement?.classList.toggle("hidden", !showBar);
      if (showBar) {
        const pct = Math.max(0, Math.min(100, (outTime / Math.max(0.1, this.totalOutDur)) * 100));
        this.progressFillEl.style.width = `${pct.toFixed(1)}%`;
      }
    }
    if (this.hookEl) {
      const hookTxt = String(this.edl.hook_banner || "").trim();
      const showHook = Boolean(hookTxt && outTime <= 3.0);
      this.hookEl.textContent = hookTxt;
      this.hookEl.classList.toggle("hidden", !showHook);
    }

    // 4. Word-Level Captions
    this._renderCaptions(win, clampedSrc);

    this.onTimeUpdate?.({
      outTime,
      totalOutDur: this.totalOutDur,
      srcTime: clampedSrc,
      activeSegIdx: win.idx,
      segCount: this.windows.length,
    });
  }

  _startLoop() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    const step = () => {
      if (!this.active) {
        this._rafId = 0;
        return;
      }
      this.renderFrameNow();
      this._rafId = requestAnimationFrame(step);
    };
    this._rafId = requestAnimationFrame(step);
  }
}
