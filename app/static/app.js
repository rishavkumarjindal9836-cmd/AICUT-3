const apiFetch = (url, opts) => (window.AiCUTApi ? window.AiCUTApi.apiFetch(url, opts) : fetch(url, opts));
const resolveApiUrl = (url) => (window.AiCUTApi ? window.AiCUTApi.resolveUrl(url) : url);

const state = {
  rawFiles: [],
  clipMetaCache: new WeakMap(),
  clipConfigs: new WeakMap(),
  refFile: null,
  refCacheId: "",
  musicFile: null,
  musicLibraryId: "",
  showcases: [],
  stylePresets: {},
  showcaseFilter: "all",
  modalShowcaseId: "",
  musicLibrary: [],
  musicSearchResults: [],
  activeMusicTab: "builtin",
  currentJobId: null,
  currentJobRawClips: [],
  editedVideoUrl: "",
  currentCompareSource: "edited",
  playbackSpeed: 1,
  safeZonesOn: false,
  studioMode: "simple",
  editableCuts: [],
  cutsDirty: false,
  inspectingClipIdx: -1,
  inspectingUrl: "",
  pollTimer: null,
  renderStartMs: 0,
  waveRaf: null,
  galleryFilter: "all",
  allJobs: [],
  activeCutWindows: [],
  draftProjectId: "",
  lastReport: null,
  activeProjectEdl: null,
  variantsById: {},
  liveVariantActive: false,
};

function getClipConfig(file) {
  if (!state.clipConfigs.has(file)) {
    state.clipConfigs.set(file, { trim_start: 0, trim_end: 0, role: "auto", muted: false });
  }
  return state.clipConfigs.get(file);
}

function applyStylePresetToControls(styleKey) {
  const preset = state.stylePresets?.[styleKey];
  if (!preset) return;
  if (el("optProgressBar")) el("optProgressBar").checked = Boolean(preset.progress_bar);
  if (el("optFilmGrain")) el("optFilmGrain").checked = Boolean(preset.film_grain);
  if (el("optOledPop")) el("optOledPop").checked = preset.oled_pop !== undefined ? Boolean(preset.oled_pop) : true;
  if (el("optSfxEnabled")) el("optSfxEnabled").checked = preset.sfx_enabled !== undefined ? Boolean(preset.sfx_enabled) : true;
}

function gatherStudioOptions() {
  const lufsRaw = el("optTargetLufs")?.value || "auto";
  return {
    remove_silence: el("optRemoveSilence") ? el("optRemoveSilence").checked : true,
    remove_retakes: el("optRemoveRetakes") ? el("optRemoveRetakes").checked : true,
    silence_tightness: el("optSilenceTightness")?.value || "balanced",
    dynamic_zoom: el("optDynamicZoom") ? el("optDynamicZoom").checked : true,
    zoom_strength: el("optZoomStrength")?.value || "medium",
    captions_mode: el("optCaptionsMode")?.value || "auto",
    caption_theme: el("optCaptionTheme")?.value || "auto",
    caption_word_pace: el("optCaptionWordPace")?.value || "auto",
    caption_position: el("optCaptionPos")?.value || "bottom",
    caption_scale: Number(el("optCaptionScale")?.value || 1.0),
    caption_font: el("optCaptionFont")?.value || "auto",
    framing_mode: el("optFramingMode")?.value || "auto",
    transition: el("optTransition")?.value || "auto",
    color_preset: el("optColorPreset")?.value || "auto",
    brightness_offset: Number(el("optBrightOffset")?.value || 0),
    contrast_mult: Number(el("optContrastMult")?.value || 1.0),
    saturation_mult: Number(el("optSatMult")?.value || 1.0),
    voice_cleanup: el("optVoiceCleanup") ? el("optVoiceCleanup").checked : true,
    denoise_audio: el("optDenoiseAudio") ? el("optDenoiseAudio").checked : false,
    target_lufs: lufsRaw === "auto" ? null : Number(lufsRaw),
    hook_banner: (el("optHookBanner")?.value || "").trim(),
    top_topic_banner: (el("optTopTopicBanner")?.value || "").trim(),
    smart_face_crop: el("optSmartFaceCrop") ? el("optSmartFaceCrop").checked : true,
    smart_motion: el("optSmartMotion") ? el("optSmartMotion").checked : true,
    speed_ramp: el("optSpeedRamp") ? el("optSpeedRamp").checked : true,
    oled_pop: el("optOledPop") ? el("optOledPop").checked : true,
    film_grain: el("optFilmGrain") ? el("optFilmGrain").checked : null,
    progress_bar: el("optProgressBar") ? el("optProgressBar").checked : null,
    sfx_enabled: el("optSfxEnabled") ? el("optSfxEnabled").checked : true,
    loop_ending: el("optLoopEnding") ? el("optLoopEnding").checked : false,
    dedup_clips: el("optDedupClips") ? el("optDedupClips").checked : true,
    auto_arrange: el("optAutoArrange") ? el("optAutoArrange").checked : true,
    asr_model: el("optAsrModel")?.value || "auto",
    asr_language: el("optAsrLang")?.value || "auto",
    beat_sync: el("optBeatSync") ? el("optBeatSync").checked : true,
  };
}

function updateGuidedAndEstimate() {
  const count = state.rawFiles.length;
  const s1 = el("gStep1");
  const s2 = el("gStep2");
  const s3 = el("gStep3");
  const pill = el("liveEstimatePill");
  if (!pill) return;

  s1?.classList.toggle("done", count > 0);
  const hasGoal = Boolean(el("styleSelect")?.value || state.refFile || state.refCacheId || el("customPrompt")?.value.trim());
  s2?.classList.toggle("done", hasGoal);
  s3?.classList.toggle("active", count > 0);

  if (count === 0) {
    pill.textContent = "Add clips to start · zero editing needed";
    pill.classList.remove("ready");
    return;
  }

  let knownDur = 0;
  state.rawFiles.forEach((f) => {
    const m = state.clipMetaCache.get(f);
    if (m?.durationSec) {
      const cfg = getClipConfig(f);
      const endT = cfg.trim_end > cfg.trim_start ? Math.min(m.durationSec, cfg.trim_end) : m.durationSec;
      knownDur += Math.max(0, endT - Math.min(m.durationSec, cfg.trim_start));
    }
  });

  const durStr = knownDur > 0 ? ` (~${formatDuration(knownDur)} raw)` : "";
  const styleLabel = el("styleSelect")?.selectedOptions?.[0]?.textContent || "Auto Style";
  const capOn = el("optCaptionsMode")?.value !== "none";
  pill.textContent = `${count} clip${count === 1 ? "" : "s"}${durStr} → ${styleLabel}${capOn ? " + Captions" : ""}`;
  pill.classList.add("ready");
}

const el = (id) => document.getElementById(id);

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let val = bytes;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDuration(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function showError(msg) {
  const banner = el("formError");
  if (!msg) {
    banner.classList.add("hidden");
    banner.textContent = "";
    return;
  }
  banner.textContent = msg;
  banner.classList.remove("hidden");
}

async function checkHealth() {
  try {
    const res = await apiFetch("/api/health");
    const data = await res.json();
    if (data.gemini_configured) {
      el("engineBadgeText").textContent = "FFmpeg + Whisper + Gemini Director Active";
      el("sidebarEngineLabel").textContent = "Gemini Director Active";
    } else if (data.ffmpeg_ready) {
      el("engineBadgeText").textContent = "FFmpeg + Whisper Local Engine Ready";
      el("sidebarEngineLabel").textContent = "Local Engine Active";
    } else {
      el("engineBadgeText").textContent = "FFmpeg Not Detected";
      el("sidebarEngineLabel").textContent = "Engine Check Needed";
    }
    el("geminiStatusHint").textContent = data.gemini_masked
      ? `Active key: ${data.gemini_masked}`
      : "No API key set — running free local engine mode.";
    if (el("freesoundStatusHint")) {
      el("freesoundStatusHint").textContent = data.freesound_masked
        ? `Active Freesound key: ${data.freesound_masked}`
        : "Optional — Openverse & iTunes work without a key.";
    }
  } catch {
    el("engineBadgeText").textContent = "Connecting to engine...";
  }
}

/* CLIENT-SIDE INSTANT VIDEO FILMSTRIP THUMBNAIL + METADATA */
function extractLocalVideoMeta(file) {
  if (state.clipMetaCache.has(file)) {
    return Promise.resolve(state.clipMetaCache.get(file));
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    v.playsInline = true;
    let settled = false;

    const finish = (meta) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      state.clipMetaCache.set(file, meta);
      resolve(meta);
    };

    const timer = setTimeout(() => {
      finish({ thumbUrl: "", durationText: formatBytes(file.size), dimsText: "" });
    }, 2500);

    v.onloadedmetadata = () => {
      const dur = v.duration || 0;
      const dims = v.videoWidth && v.videoHeight ? `${v.videoWidth}×${v.videoHeight}` : "";
      v.currentTime = Math.min(0.6, Math.max(0, dur * 0.2));
      v.dataset.durSec = String(dur || 0);
      v.dataset.durText = dur > 0 ? formatDuration(dur) : formatBytes(file.size);
      v.dataset.dims = dims;
    };

    v.onseeked = () => {
      clearTimeout(timer);
      const durSec = Number(v.dataset.durSec || 0);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 240;
        canvas.height = 135;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        const thumbUrl = canvas.toDataURL("image/jpeg", 0.75);
        finish({
          thumbUrl,
          durationSec: durSec,
          durationText: v.dataset.durText || formatBytes(file.size),
          dimsText: v.dataset.dims || "",
        });
      } catch {
        finish({
          thumbUrl: "",
          durationSec: durSec,
          durationText: v.dataset.durText || formatBytes(file.size),
          dimsText: v.dataset.dims || "",
        });
      }
    };

    v.onerror = () => {
      clearTimeout(timer);
      finish({ thumbUrl: "", durationSec: 0, durationText: formatBytes(file.size), dimsText: "" });
    };

    v.src = url;
  });
}

function syncAttachmentsVisibility() {
  const hasAny =
    state.rawFiles.length > 0 ||
    state.refFile !== null ||
    state.refCacheId !== "" ||
    state.musicFile !== null ||
    state.musicLibraryId !== "";
  el("attachmentsArea").classList.toggle("hidden", !hasAny);
  el("clearRawBtn")?.classList.toggle("hidden", state.rawFiles.length === 0);
  updateGuidedAndEstimate();
}

function openClipInspector(idx) {
  const file = state.rawFiles[idx];
  if (!file) return;
  const modal = el("clipInspectorModal");
  const vid = el("inspectorVideo");
  const cfg = getClipConfig(file);
  state.inspectingClipIdx = idx;

  if (state.inspectingUrl) {
    URL.revokeObjectURL(state.inspectingUrl);
    state.inspectingUrl = "";
  }
  state.inspectingUrl = URL.createObjectURL(file);
  vid.src = state.inspectingUrl;
  vid.load();

  el("clipInspectTitle").textContent = `Clip #${idx + 1}: ${file.name}`;
  el("clipTrimStartInput").value = String(cfg.trim_start || 0);
  el("clipTrimEndInput").value = String(cfg.trim_end || 0);
  el("clipRoleSelect").value = cfg.role || "auto";
  el("clipMutedChk").checked = Boolean(cfg.muted);
  modal.classList.remove("hidden");
}

function closeClipInspector() {
  const modal = el("clipInspectorModal");
  const vid = el("inspectorVideo");
  vid.pause();
  vid.removeAttribute("src");
  vid.load();
  if (state.inspectingUrl) {
    URL.revokeObjectURL(state.inspectingUrl);
    state.inspectingUrl = "";
  }
  state.inspectingClipIdx = -1;
  modal.classList.add("hidden");
}

async function renderRawClips() {
  const list = el("rawClipList");
  list.innerHTML = "";
  syncAttachmentsVisibility();

  for (let idx = 0; idx < state.rawFiles.length; idx++) {
    const file = state.rawFiles[idx];
    const cfg = getClipConfig(file);
    const hasTrim = cfg.trim_start > 0 || cfg.trim_end > 0;
    const roleLabel = cfg.role === "aroll" ? "Speech" : cfg.role === "broll" ? "B-Roll" : "Auto";

    const card = document.createElement("div");
    card.className = "film-card";
    card.innerHTML = `
      <div class="film-thumb-wrap" data-inspect="${idx}" title="Click to preview & trim clip">
        <span class="film-badge-tl">#${idx + 1}</span>
        ${hasTrim ? `<span class="film-badge-trim">${cfg.trim_start.toFixed(1)}s–${cfg.trim_end > 0 ? cfg.trim_end.toFixed(1) + "s" : "end"}</span>` : ""}
        <span class="film-badge-br">${formatBytes(file.size)}</span>
      </div>
      <div class="film-foot">
        <span class="film-name" title="${file.name}">${file.name}</span>
        <div class="film-actions">
          <button type="button" class="mini-act-btn" data-trim="${idx}" title="Preview & trim In/Out">✂</button>
          <button type="button" class="mini-act-btn" data-mute="${idx}" title="${cfg.muted ? "Unmute clip" : "Mute clip"}">${cfg.muted ? "🔇" : "🔊"}</button>
          ${idx > 0 ? `<button type="button" class="mini-act-btn" data-up="${idx}" title="Move left">←</button>` : ""}
          ${idx < state.rawFiles.length - 1 ? `<button type="button" class="mini-act-btn" data-down="${idx}" title="Move right">→</button>` : ""}
          <button type="button" class="mini-act-btn" data-del="${idx}" title="Remove clip">✕</button>
        </div>
      </div>
      <div class="film-trim-meta">
        <span class="film-role-tag">${roleLabel}</span>
        <span class="mono-meta">${hasTrim ? "Trimmed" : "Full take"}</span>
      </div>
    `;
    list.appendChild(card);

    extractLocalVideoMeta(file).then((meta) => {
      if (!card.isConnected) return;
      const wrap = card.querySelector(".film-thumb-wrap");
      const badge = card.querySelector(".film-badge-br");
      if (meta.thumbUrl) {
        const img = document.createElement("img");
        img.src = meta.thumbUrl;
        img.alt = file.name;
        wrap.prepend(img);
      }
      if (badge) {
        badge.textContent = meta.dimsText ? `${meta.durationText} · ${meta.dimsText}` : meta.durationText;
      }
      updateGuidedAndEstimate();
    });
  }

  list.querySelectorAll("[data-inspect], [data-trim]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const idx = Number(btn.dataset.inspect ?? btn.dataset.trim);
      openClipInspector(idx);
    });
  });

  list.querySelectorAll("[data-mute]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const file = state.rawFiles[Number(btn.dataset.mute)];
      if (!file) return;
      const cfg = getClipConfig(file);
      cfg.muted = !cfg.muted;
      renderRawClips();
    });
  });

  list.querySelectorAll("[data-up]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const i = Number(btn.dataset.up);
      [state.rawFiles[i - 1], state.rawFiles[i]] = [state.rawFiles[i], state.rawFiles[i - 1]];
      renderRawClips();
    });
  });
  list.querySelectorAll("[data-down]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const i = Number(btn.dataset.down);
      [state.rawFiles[i + 1], state.rawFiles[i]] = [state.rawFiles[i], state.rawFiles[i + 1]];
      renderRawClips();
    });
  });
  list.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      state.rawFiles.splice(Number(btn.dataset.del), 1);
      renderRawClips();
    });
  });
}

function addRawFiles(files) {
  for (const f of files) {
    state.rawFiles.push(f);
  }
  renderRawClips();
  showError("");
}

async function handleReferenceSelected(files) {
  const file = files[0];
  if (!file) return;
  state.refFile = file;
  state.refCacheId = "";

  el("refChipRow").classList.remove("hidden");
  el("refFileName").textContent = file.name;
  el("refAnalyzeStatus").textContent = "Analyzing Style DNA...";
  el("refDnaPanel").classList.add("hidden");
  syncAttachmentsVisibility();

  const fd = new FormData();
  fd.append("reference_video", file);
  try {
    const res = await apiFetch("/api/analyze-reference", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Reference analysis failed");
    state.refCacheId = data.reference_cache_id;
    renderDna(data.dna);
  } catch {
    el("refAnalyzeStatus").textContent = "Queued for render analysis";
  }
}

function renderDna(dna) {
  if (!dna) return;
  el("refAnalyzeStatus").textContent = `${dna.pacing_label.replace("_", " ").toUpperCase()} DNA`;
  el("refDnaGrid").innerHTML = `
    <div class="dna-stat"><span>Avg Cut</span><strong>${dna.avg_shot_duration}s</strong></div>
    <div class="dna-stat"><span>Tempo</span><strong>${dna.cuts_per_minute}/min</strong></div>
    <div class="dna-stat"><span>Aspect</span><strong>${dna.aspect_ratio}</strong></div>
    <div class="dna-stat"><span>Loudness</span><strong>${dna.target_lufs} LUFS</strong></div>
    <div class="dna-stat"><span>Zoom</span><strong>${dna.recommended_zoom}x</strong></div>
    <div class="dna-stat"><span>Captions</span><strong>${dna.recommended_captions.replace("_", " ")}</strong></div>
  `;
  el("refAiNotes").textContent = dna.ai_notes || "";
  el("refDnaPanel").classList.remove("hidden");
}

function clearReference() {
  state.refFile = null;
  state.refCacheId = "";
  el("refChipRow").classList.add("hidden");
  el("refDnaPanel").classList.add("hidden");
  syncAttachmentsVisibility();
}

function showView(view) {
  const isHome = view === "home";
  el("composerHome").classList.toggle("hidden", !isHome);
  el("workbenchView").classList.toggle("hidden", isHome);
  if (isHome) {
    stopRenderWaveform();
    el("progressView").classList.add("hidden");
    el("resultView").classList.add("hidden");
  }
}

function startRenderWaveform() {
  stopRenderWaveform();
  const canvas = el("renderWaveCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  let tick = 0;

  const draw = () => {
    tick++;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    for (let x = 0; x < w; x += 6) {
      const amp = 4 + Math.abs(Math.sin(x * 0.045 + tick * 0.08) * Math.cos(x * 0.018 - tick * 0.04)) * 32;
      ctx.fillStyle = (x / w) < 0.5 ? "rgba(108, 92, 231, 0.85)" : "rgba(255, 107, 107, 0.85)";
      ctx.fillRect(x, (h - amp) / 2, 3, amp);
    }
    if (el("progressElapsed") && state.renderStartMs) {
      const sec = Math.max(0, Math.floor((Date.now() - state.renderStartMs) / 1000));
      el("progressElapsed").textContent = `${sec}s`;
    }
    state.waveRaf = requestAnimationFrame(draw);
  };
  state.waveRaf = requestAnimationFrame(draw);
}

function stopRenderWaveform() {
  if (state.waveRaf) {
    cancelAnimationFrame(state.waveRaf);
    state.waveRaf = null;
  }
}

function updateProgressUI(job) {
  const pct = Math.min(100, Math.max(4, Number(job.progress || 4)));
  el("wbTitle").textContent = job.title || "Untitled Edit";
  el("wbStatusPill").textContent = `${pct}% · Rendering`;
  el("progressTitle").textContent = job.title || "Editing your footage...";
  el("progressStage").textContent = job.stage || "Working...";
  el("progressPct").textContent = `${pct}%`;
  el("progressBar").style.width = `${pct}%`;

  document.querySelectorAll(".live-checklist .chk").forEach((node) => {
    node.classList.toggle("done", pct >= Number(node.dataset.min || 0));
  });
  window.dispatchEvent(new CustomEvent("aicut:progress", { detail: { job } }));
}

function setCompareSource(source) {
  state.currentCompareSource = source;
  state.liveVariantActive = source === "variant_live";
  document.querySelectorAll(".ab-tab").forEach((b) => b.classList.toggle("active", b.dataset.source === source));
  const rawSel = el("rawCompareSelect");
  const videoEl = el("resultVideo");
  const vpEl = el("studioLiveViewport");
  if (!videoEl) return;

  if (source === "variant_live") {
    rawSel?.classList.add("hidden");
    window.dispatchEvent(new CustomEvent("aicut:compareChanged", { detail: { source: "variant_live" } }));
    return;
  }

  if (vpEl) vpEl.dataset.aspect = "auto-native";
  videoEl.style.transform = "";
  window.dispatchEvent(new CustomEvent("aicut:compareChanged", { detail: { source } }));

  if (source === "raw" && state.currentJobRawClips.length > 0 && state.currentJobId) {
    rawSel?.classList.remove("hidden");
    const clipIdx = Number(rawSel?.value || 0);
    videoEl.src = resolveApiUrl(`/api/jobs/${state.currentJobId}/raw/${clipIdx}?t=${Date.now()}`);
  } else {
    rawSel?.classList.add("hidden");
    videoEl.src = state.editedVideoUrl;
  }
  videoEl.load();
  videoEl.playbackRate = state.playbackSpeed || 1;
}

function renderEditableCuts(rep) {
  const strip = el("timelineStrip");
  const cutsList = el("cutsList");
  const videoEl = el("resultVideo");
  strip.innerHTML = "";
  cutsList.innerHTML = "";
  state.activeCutWindows = [];

  const cuts = state.editableCuts;
  const activeCount = cuts.filter((c) => c.enabled !== false).length;
  el("cutCountLabel").textContent = `${activeCount}/${cuts.length} active`;
  el("applyCutsBar")?.classList.toggle("hidden", !state.cutsDirty);

  const overlapMap = {
    crossfade: 0.25, dip_black: 0.25,
    light_leak: 0.20, glitch: 0.20, chromatic_split: 0.20, whip_slide: 0.20,
    zoom_punch: 0.16, flash_white: 0.12,
  };
  let cursor = 0;
  const xfade = activeCount > 1 ? (overlapMap[rep?.transition] || 0) : 0;

  cuts.forEach((c, idx) => {
    const isEnabled = c.enabled !== false;
    const rawSpan = Math.max(0.4, Number(c.source_end) - Number(c.source_start));
    const spd = Math.max(0.5, Number(c.speed_factor || 1));
    const segDur = rawSpan / spd;
    const startAt = Math.max(0, cursor);
    const endAt = isEnabled ? startAt + segDur : startAt;
    state.activeCutWindows.push({ startAt, endAt, index: idx, enabled: isEnabled });
    if (isEnabled) {
      cursor += segDur - (idx < cuts.length - 1 ? xfade : 0);
    }

    if (isEnabled) {
      const block = document.createElement("div");
      block.className = "strip-seg";
      block.style.flex = String(segDur);
      block.title = `Cut #${idx + 1} (${startAt.toFixed(1)}s)`;
      block.addEventListener("click", () => {
        if (state.currentCompareSource !== "edited") setCompareSource("edited");
        videoEl.currentTime = startAt;
        videoEl.play().catch(() => {});
      });
      strip.appendChild(block);
    }

    const row = document.createElement("div");
    row.className = `cut-item${isEnabled ? "" : " disabled-cut"}`;
    const escapedText = String(c.text || "").replace(/"/g, "&quot;");
    row.innerHTML = `
      <div class="cut-top-bar">
        <input type="checkbox" class="cut-chk" ${isEnabled ? "checked" : ""} title="Include or skip cut" />
        <span class="cut-idx" title="Click to jump video to this cut">#${idx + 1}</span>
        <span class="cut-meta">${c.source_clip} (${segDur.toFixed(1)}s)</span>
        <div class="cut-controls-mini">
          <input type="number" class="cut-time-inp" data-field="start" step="0.1" min="0" value="${Number(c.source_start).toFixed(1)}" title="Source In (sec)" />
          <span>→</span>
          <input type="number" class="cut-time-inp" data-field="end" step="0.1" min="0.5" value="${Number(c.source_end).toFixed(1)}" title="Source Out (sec)" />
          <button type="button" class="mini-act-btn" data-zoom title="Toggle punch-in zoom">${Number(c.zoom_factor || 1) > 1.02 ? Number(c.zoom_factor).toFixed(2) + "x" : "1x"}</button>
          <button type="button" class="mini-act-btn" data-cut-mute title="Mute cut audio">${c.muted ? "🔇" : "🔊"}</button>
          ${idx > 0 ? `<button type="button" class="mini-act-btn" data-move="-1" title="Move cut up">↑</button>` : ""}
          ${idx < cuts.length - 1 ? `<button type="button" class="mini-act-btn" data-move="1" title="Move cut down">↓</button>` : ""}
        </div>
      </div>
      <input type="text" class="cut-caption-input" value="${escapedText}" placeholder="Spoken caption text (leave empty for B-roll)" />
    `;

    // Seek on clicking top metadata or index badge (not inputs/buttons)
    row.querySelector(".cut-idx")?.addEventListener("click", () => {
      if (!isEnabled) return;
      if (state.currentCompareSource !== "edited") setCompareSource("edited");
      videoEl.currentTime = startAt;
      videoEl.play().catch(() => {});
    });

    row.querySelector(".cut-chk")?.addEventListener("change", (e) => {
      c.enabled = e.target.checked;
      state.cutsDirty = true;
      window.dispatchEvent(new CustomEvent("aicut:cutsChanged", { detail: { label: `Toggle Cut #${idx + 1}` } }));
      renderEditableCuts(rep);
    });

    row.querySelectorAll(".cut-time-inp").forEach((inp) => {
      inp.addEventListener("change", () => {
        const val = Math.max(0, Number(inp.value) || 0);
        if (inp.dataset.field === "start") {
          c.source_start = Number(val.toFixed(2));
          if (c.source_end <= c.source_start + 0.45) c.source_end = Number((c.source_start + 0.5).toFixed(2));
        } else {
          c.source_end = Number(Math.max(c.source_start + 0.45, val).toFixed(2));
        }
        state.cutsDirty = true;
        window.dispatchEvent(new CustomEvent("aicut:cutsChanged", { detail: { label: `Trim Cut #${idx + 1}` } }));
        renderEditableCuts(rep);
      });
    });

    row.querySelector("[data-zoom]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      c.zoom_factor = Number(c.zoom_factor || 1) > 1.02 ? 1.0 : 1.1;
      state.cutsDirty = true;
      window.dispatchEvent(new CustomEvent("aicut:cutsChanged", { detail: { label: `Zoom Cut #${idx + 1}` } }));
      renderEditableCuts(rep);
    });

    row.querySelector("[data-cut-mute]")?.addEventListener("click", (e) => {
      e.stopPropagation();
      c.muted = !c.muted;
      state.cutsDirty = true;
      window.dispatchEvent(new CustomEvent("aicut:cutsChanged", { detail: { label: `Mute Cut #${idx + 1}` } }));
      renderEditableCuts(rep);
    });

    row.querySelectorAll("[data-move]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const delta = Number(btn.dataset.move);
        const target = idx + delta;
        if (target < 0 || target >= cuts.length) return;
        [cuts[idx], cuts[target]] = [cuts[target], cuts[idx]];
        state.cutsDirty = true;
        window.dispatchEvent(new CustomEvent("aicut:cutsChanged", { detail: { label: `Reorder Cut #${idx + 1}` } }));
        renderEditableCuts(rep);
      });
    });

    row.querySelector(".cut-caption-input")?.addEventListener("input", (e) => {
      c.text = e.target.value;
      state.cutsDirty = true;
      el("applyCutsBar")?.classList.remove("hidden");
    });
    row.querySelector(".cut-caption-input")?.addEventListener("change", () => {
      window.dispatchEvent(new CustomEvent("aicut:cutsChanged", { detail: { label: `Edit Caption #${idx + 1}` } }));
    });

    cutsList.appendChild(row);
  });
  window.dispatchEvent(new CustomEvent("aicut:cutsRendered", { detail: { report: rep } }));
}

const WB_LUT_CSS = {
  clean: "none",
  skin_soft: "brightness(1.03) saturate(1.06) sepia(0.06)",
  vibrant: "contrast(1.10) saturate(1.22)",
  warm_film: "contrast(1.08) saturate(1.08) sepia(0.14)",
  warm_kodak: "brightness(1.02) contrast(1.06) saturate(1.12) sepia(0.18)",
  vintage_wash: "brightness(1.04) contrast(0.92) saturate(0.86) sepia(0.22)",
  moody: "brightness(0.96) contrast(1.18) saturate(0.92)",
  luxury_dark: "brightness(0.92) contrast(1.25) saturate(0.76)",
  teal_cinema: "contrast(1.15) saturate(0.94) hue-rotate(-6deg)",
  mono_noir: "grayscale(1) contrast(1.22) brightness(0.97)",
};

function applyLiveVideoLookPreview(lutKey, resetFilter = false) {
  const videoEl = el("resultVideo");
  if (!videoEl) return;
  videoEl.style.filter = resetFilter ? "none" : (WB_LUT_CSS[lutKey] || "none");
}

function formatDurationMs(ms) {
  const n = Number(ms || 0);
  if (!Number.isFinite(n) || n <= 0) return "0ms";
  if (n < 1000) return `${Math.round(n)}ms`;
  return `${(n / 1000).toFixed(2)}s`;
}

function renderSpeedBenchmarkCard(job, rep) {
  const card = el("wbSpeedCard");
  if (!card) return;
  const t = (job && job.timings) || (rep && rep.timings) || null;
  if (!t || typeof t !== "object") {
    card.classList.add("hidden");
    return;
  }
  card.classList.remove("hidden");
  if (el("speedEncoderBadge")) el("speedEncoderBadge").textContent = t.encoder_label || t.encoder || "libx264";
  if (el("speedFactorBadge")) {
    const rt = Number(t.realtime_factor || 0);
    el("speedFactorBadge").textContent = rt > 0 ? `${rt.toFixed(2)}x realtime` : t.speed_label || "completed";
  }
  if (el("speedProxyVal")) el("speedProxyVal").textContent = formatDurationMs(t.proxy_ms);
  if (el("speedTranscribeVal")) el("speedTranscribeVal").textContent = formatDurationMs(t.transcribe_ms);
  if (el("speedAudioVal")) el("speedAudioVal").textContent = formatDurationMs(t.audio_ms);
  if (el("speedRenderVal")) el("speedRenderVal").textContent = formatDurationMs(t.render_ms);
  if (el("speedTotalVal")) el("speedTotalVal").textContent = formatDurationMs(t.total_ms);

  const noteEl = el("speedCompareNote");
  if (!noteEl) return;
  const totalMs = Number(t.total_ms || 0);
  const outDur = Number(t.output_duration_sec || rep.final_duration || 0);
  let compareMsg = `${outDur.toFixed(2)}s output · ${t.encoder || "libx264"}`;
  try {
    const rawPrev = localStorage.getItem("aicut_last_speed_run");
    const prev = rawPrev ? JSON.parse(rawPrev) : null;
    if (prev && prev.job_id !== job.job_id && Number(prev.total_ms) > 0 && totalMs > 0) {
      const deltaMs = totalMs - Number(prev.total_ms);
      const sign = deltaMs <= 0 ? "faster" : "slower";
      compareMsg = `Prev (${prev.encoder || "cpu"}): ${formatDurationMs(prev.total_ms)} (${Number(prev.realtime_factor || 0).toFixed(2)}x) · ${formatDurationMs(Math.abs(deltaMs))} ${sign}`;
    }
    localStorage.setItem(
      "aicut_last_speed_run",
      JSON.stringify({
        job_id: job.job_id,
        total_ms: totalMs,
        realtime_factor: Number(t.realtime_factor || 0),
        encoder: t.encoder || "libx264",
      })
    );
  } catch (_) {}
  noteEl.textContent = compareMsg;
}

function showResult(job) {
  stopRenderWaveform();
  showView("workbench");
  el("progressView").classList.add("hidden");
  el("resultView").classList.remove("hidden");
  el("downloadBtn").classList.remove("hidden");
  el("exportActionGroup")?.classList.remove("hidden");

  state.currentJobId = job.job_id;
  const rep = job.report || {};

  el("wbTitle").textContent = rep.title || job.title || "AiCUT Edit";
  el("wbStatusPill").textContent = "Ready";
  el("downloadBtn").href = resolveApiUrl(job.download_url || `/api/jobs/${job.job_id}/video?download=1`);
  if (el("downloadSrtBtn")) el("downloadSrtBtn").href = resolveApiUrl(`/api/jobs/${job.job_id}/subtitles.srt`);
  if (el("downloadXmlBtn")) el("downloadXmlBtn").href = resolveApiUrl(`/api/jobs/${job.job_id}/timeline.fcpxml`);
  if (el("downloadJsonBtn")) el("downloadJsonBtn").href = resolveApiUrl(`/api/jobs/${job.job_id}/report.json`);

  const rawVideoUrl = resolveApiUrl(job.video_url || `/api/jobs/${job.job_id}/video`);
  state.editedVideoUrl = `${rawVideoUrl}${rawVideoUrl.includes("?") ? "&" : "?"}t=${Date.now()}`;
  state.currentJobRawClips = job.raw_clips || [];
  const rawSel = el("rawCompareSelect");
  if (rawSel) {
    rawSel.innerHTML = "";
    state.currentJobRawClips.forEach((rc) => {
      const opt = document.createElement("option");
      opt.value = String(rc.clip_index);
      opt.textContent = `Raw #${rc.clip_index + 1}: ${rc.filename}`;
      rawSel.appendChild(opt);
    });
  }
  setCompareSource("edited");
  applyLiveVideoLookPreview("clean", true);

  el("mDuration").textContent = `${rep.total_raw_duration || 0}s → ${rep.final_duration || 0}s`;
  el("mSaved").textContent = `${rep.time_saved_sec || 0}s`;
  el("mResolution").textContent = `${rep.resolution || ""} (${rep.aspect_ratio || ""})`;
  el("mBrain").textContent = rep.director_mode === "gemini_director" ? "Gemini Director" : "Local AI Engine";
  el("resSummaryText").textContent = rep.director_summary || "Edit complete.";
  if (el("wbAudioTelemetry")) {
    const lufs = rep.measured_lufs != null ? `${rep.measured_lufs} LUFS` : `${rep.target_lufs || -14} LUFS`;
    const peak = rep.measured_true_peak_dbtp != null ? ` · ${rep.measured_true_peak_dbtp} dBTP` : "";
    el("wbAudioTelemetry").textContent = `${lufs}${peak}`;
  }
  renderSpeedBenchmarkCard(job, rep);
  if (el("wbLookGrade")) el("wbLookGrade").value = rep.color_preset || "vibrant";
  if (el("wbLookTrans")) el("wbLookTrans").value = rep.transition || "hard_cut";
  if (el("wbLookGrain")) el("wbLookGrain").checked = Boolean(rep.film_grain);

  el("reeditStyle").value = rep.style_key || "viral_short";
  el("reeditDur").value = job.target_duration || "auto";
  el("reeditPrompt").value = job.custom_prompt || "";

  state.editableCuts = (rep.cuts || []).map((c, idx) => ({
    ...c,
    orig_index: typeof c.orig_index === "number" ? c.orig_index : idx,
    enabled: c.enabled !== false,
    muted: Boolean(c.muted),
  }));
  state.cutsDirty = false;
  state.lastReport = rep;
  state.activeProjectEdl = rep.edl || null;
  renderEditableCuts(rep);
  window.dispatchEvent(new CustomEvent("aicut:resultLoaded", { detail: { job, report: rep } }));
}

function buildSyncedEdlForRender(baseEdl) {
  const edl = JSON.parse(JSON.stringify(baseEdl));
  if (el("wbLookGrade")?.value) edl.color_preset = el("wbLookGrade").value;
  if (el("wbLookTrans")?.value) edl.transition = el("wbLookTrans").value;
  if (el("wbLookGrain")) edl.film_grain = Boolean(el("wbLookGrain").checked);

  if (Array.isArray(state.editableCuts) && state.editableCuts.length) {
    const byId = new Map((edl.segments || []).map((s) => [s.id, s]));
    edl.segments = state.editableCuts.map((c, idx) => {
      const exactPrev = byId.get(c.id);
      const prev = exactPrev || (edl.segments || []).find((s) => Number(s.clip_index || 0) === Number(c.clip_index || 0)) || {};
      const st = Number(c.source_start ?? prev.start ?? 0);
      const en = Math.max(st + 0.25, Number(c.source_end ?? prev.end ?? st + 0.5));
      const matchedWords = Array.isArray(exactPrev?.words)
        ? exactPrev.words.filter((w) => w.end >= st - 0.1 && w.start <= en + 0.1)
        : [];
      return {
        ...prev,
        id: c.id || `seg_${idx}`,
        orig_index: idx,
        clip_index: Number(c.clip_index ?? prev.clip_index ?? 0),
        clip_path: c.clip_path || exactPrev?.clip_path || prev.clip_path || "",
        clip_filename: c.source_clip || prev.clip_filename || "clip.mp4",
        start: st,
        end: en,
        enabled: c.enabled !== false,
        zoom_factor: Number(c.zoom_factor ?? exactPrev?.zoom_factor ?? 1),
        speed_factor: Number(c.speed_factor ?? exactPrev?.speed_factor ?? 1),
        muted: Boolean(c.muted),
        text: String(c.text ?? exactPrev?.text ?? ""),
        words: matchedWords,
        keyframes: Array.isArray(exactPrev?.keyframes) ? exactPrev.keyframes : [],
        audio_lead_in_sec: Number(c.audio_lead_in_sec ?? exactPrev?.audio_lead_in_sec ?? 0),
        audio_trail_out_sec: Number(c.audio_trail_out_sec ?? exactPrev?.audio_trail_out_sec ?? 0),
      };
    });
  }
  return edl;
}

async function exportSelectedEdl(jobId, edl) {
  if (!jobId || !edl) return;
  try {
    const res = await apiFetch("/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ job_id: jobId, edl }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Cloud export failed to start");
    el("draftProjectBanner")?.classList.add("hidden");
    el("draftLiveDeck")?.classList.add("hidden");
    startPolling(jobId);
  } catch (err) {
    (window.AiCUTToast || alert)(err.message, "error");
  }
}

async function applyCustomCutsRender() {
  if (!state.currentJobId || !state.editableCuts.length) return;
  const active = state.editableCuts.filter((c) => c.enabled !== false);
  if (!active.length) {
    (window.AiCUTToast || alert)("Keep at least one cut enabled before rendering.", "error");
    return;
  }
  if (state.activeProjectEdl && Array.isArray(state.activeProjectEdl.segments)) {
    const mergedEdl = buildSyncedEdlForRender(state.activeProjectEdl);
    await exportSelectedEdl(state.currentJobId, mergedEdl);
    return;
  }
  const updates = {};
  if (el("wbLookGrade")) updates.color_preset = el("wbLookGrade").value;
  if (el("wbLookTrans")) updates.transition = el("wbLookTrans").value;
  if (el("wbLookGrain")) updates.film_grain = Boolean(el("wbLookGrain").checked);

  try {
    const res = await apiFetch("/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ job_id: state.currentJobId, cuts: state.editableCuts, updates }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Failed to export custom timeline");
    startPolling(state.currentJobId);
  } catch (err) {
    (window.AiCUTToast || alert)(err.message, "error");
  }
}

function startPolling(jobId) {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.currentJobId = jobId;
  state.renderStartMs = Date.now();
  showView("workbench");
  el("progressView").classList.remove("hidden");
  el("resultView").classList.add("hidden");
  el("downloadBtn").classList.add("hidden");
  el("exportActionGroup")?.classList.add("hidden");
  startRenderWaveform();

  const poll = async () => {
    try {
      const res = await apiFetch(`/api/jobs/${jobId}`);
      if (!res.ok) return;
      const job = await res.json();
      updateProgressUI(job);

      if (job.status === "completed") {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        el("submitBtn").disabled = false;
        el("submitBtnText").textContent = "Generate edit";
        showResult(job);
        loadHistory();
      } else if (job.status === "cancelled") {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        stopRenderWaveform();
        el("submitBtn").disabled = false;
        el("submitBtnText").textContent = "Generate edit";
        showView("home");
        window.AiCUTToast?.("Export cancelled cleanly.", "info");
      } else if (job.status === "failed") {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        stopRenderWaveform();
        el("submitBtn").disabled = false;
        el("submitBtnText").textContent = "Generate edit";
        showView("home");
        showError(job.error || "Editing pipeline failed.");
      }
    } catch (err) {
      console.warn(err);
    }
  };
  poll();
  state.pollTimer = setInterval(poll, 1100);
}

async function submitEdit(e) {
  e.preventDefault();
  showError("");
  if (state.draftProjectId && state.rawFiles.length === 0) {
    el("submitBtn").disabled = true;
    el("submitBtnText").textContent = "Starting...";
    try {
      const res = await apiFetch(`/api/jobs/${encodeURIComponent(state.draftProjectId)}/start-draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: el("projectTitle").value.trim() || "AiCUT Edit",
          style_key: el("styleSelect").value,
          aspect_ratio: el("aspectSelect").value,
          target_duration: el("durationSelect").value,
          custom_prompt: el("customPrompt").value.trim(),
          music_volume: Number(el("musicVolume").value || 0.18),
          reference_cache_id: state.refCacheId || "",
          music_library_id: state.musicLibraryId || "",
          studio_options: gatherStudioOptions(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not start draft edit");
      el("draftProjectBanner")?.classList.add("hidden");
      el("draftLiveDeck")?.classList.add("hidden");
      startPolling(data.job_id);
      return;
    } catch (err) {
      el("submitBtn").disabled = false;
      el("submitBtnText").textContent = "Generate edit";
      showError(err.message);
      return;
    }
  }
  if (state.rawFiles.length === 0) {
    showError("Attach at least one raw video clip first (click 'Raw clips' or drag & drop inside the box).");
    return;
  }

  const clipCfgs = state.rawFiles.map((f, idx) => ({ clip_index: idx, ...getClipConfig(f) }));

  if (!state.refFile && !state.musicFile && window.AiCUTApi) {
    el("submitBtn").disabled = true;
    el("submitBtnText").textContent = "Uploading via signed URL...";
    try {
      const imp = await window.AiCUTApi.uploadFilesViaPresignedUrls({
        files: state.rawFiles,
        title: el("projectTitle").value.trim() || "AiCUT Edit",
        styleKey: el("styleSelect").value,
        aspectRatio: el("aspectSelect").value,
        customPrompt: el("customPrompt").value.trim(),
        onProgress: (_msg, pct) => {
          el("submitBtnText").textContent = `${pct}% · Uploading...`;
        },
      });
      state.draftProjectId = imp.job_id;
      const startRes = await apiFetch(`/api/jobs/${encodeURIComponent(imp.job_id)}/start-draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: el("projectTitle").value.trim() || "AiCUT Edit",
          style_key: el("styleSelect").value,
          aspect_ratio: el("aspectSelect").value,
          target_duration: el("durationSelect").value,
          custom_prompt: el("customPrompt").value.trim(),
          music_volume: Number(el("musicVolume").value || 0.18),
          clip_configs: clipCfgs,
          reference_cache_id: state.refCacheId || "",
          music_library_id: state.musicLibraryId || "",
          studio_options: gatherStudioOptions(),
        }),
      });
      const startData = await startRes.json();
      if (!startRes.ok) throw new Error(startData.detail || "Could not start edit");
      startPolling(startData.job_id);
      return;
    } catch (err) {
      el("submitBtn").disabled = false;
      el("submitBtnText").textContent = "Generate edit";
      showError(err.message);
      return;
    }
  }

  const fd = new FormData();
  state.rawFiles.forEach((f) => fd.append("raw_clips", f));
  fd.append("title", el("projectTitle").value.trim() || "AiCUT Edit");
  fd.append("style_key", el("styleSelect").value);
  fd.append("aspect_ratio", el("aspectSelect").value);
  fd.append("target_duration", el("durationSelect").value);
  fd.append("custom_prompt", el("customPrompt").value.trim());
  fd.append("music_volume", el("musicVolume").value);
  fd.append("clip_configs", JSON.stringify(clipCfgs));
  fd.append("studio_options", JSON.stringify(gatherStudioOptions()));

  if (state.refCacheId) {
    fd.append("reference_cache_id", state.refCacheId);
  } else if (state.refFile) {
    fd.append("reference_video", state.refFile);
  }
  if (state.musicFile) {
    fd.append("music_file", state.musicFile);
  } else if (state.musicLibraryId) {
    fd.append("music_library_id", state.musicLibraryId);
  }

  el("submitBtn").disabled = true;
  el("submitBtnText").textContent = "Starting...";

  try {
    const res = await apiFetch("/api/jobs", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Upload failed");
    startPolling(data.job_id);
  } catch (err) {
    el("submitBtn").disabled = false;
    el("submitBtnText").textContent = "Generate edit";
    showError(err.message);
  }
}

async function triggerReedit() {
  if (!state.currentJobId) return;
  const payload = {
    style_key: el("reeditStyle").value,
    target_duration: el("reeditDur").value,
    custom_prompt: el("reeditPrompt").value.trim(),
    studio_options: gatherStudioOptions(),
  };
  try {
    const res = await apiFetch(`/api/jobs/${state.currentJobId}/reedit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Re-edit failed");
    startPolling(data.job_id);
  } catch (err) {
    (window.AiCUTToast || alert)(err.message, "error");
  }
}

const FALLBACK_GRADIENTS = [
  "linear-gradient(135deg, #6C5CE7, #9b8ff2)",
  "linear-gradient(135deg, #FF6B6B, #ff9696)",
  "linear-gradient(135deg, #FFC837, #ffe07d)",
  "linear-gradient(135deg, #181824, #6C5CE7)",
];

function renderGalleryCards() {
  const grid = el("historyGrid");
  if (el("navEditsCount")) {
    el("navEditsCount").textContent = String(state.allJobs.length);
  }

  const filtered = state.allJobs.filter((j) => {
    if (state.galleryFilter === "all") return true;
    const ar = j.report?.aspect_ratio || j.aspect_ratio;
    return ar === state.galleryFilter;
  });

  grid.innerHTML = "";
  if (!filtered.length) {
    const starterTemplates = [
      {
        title: "Viral Short-Form Template",
        desc: "9:16 vertical cuts, silence & retake cleanup, animated karaoke captions.",
        meta: "Preset · Ready to test",
        style: "viral_short",
        aspect: "9:16",
        grad: FALLBACK_GRADIENTS[0],
        badge: "9:16",
      },
      {
        title: "Clean Talking Head",
        desc: "Founder & YouTube edit removing dead pauses with crisp studio EQ.",
        meta: "Preset · Ready to test",
        style: "talking_head",
        aspect: "16:9",
        grad: FALLBACK_GRADIENTS[2],
        badge: "16:9",
      },
      {
        title: "Cinematic Montage",
        desc: "Dynamic visual highlights, smooth crossfade transitions & film grade.",
        meta: "Preset · Ready to test",
        style: "cinematic",
        aspect: "16:9",
        grad: FALLBACK_GRADIENTS[3],
        badge: "FILM",
      },
      {
        title: "UGC / Product Ad",
        desc: "Hook-first pacing, bold captions & high-contrast product pop.",
        meta: "Preset · Ready to test",
        style: "ugc_ad",
        aspect: "9:16",
        grad: FALLBACK_GRADIENTS[1],
        badge: "AD",
      },
    ];
    starterTemplates.forEach((tpl) => {
      const card = document.createElement("div");
      card.className = "recent-app-card";
      card.innerHTML = `
        <div class="recent-app-thumbnail">
          <div class="fallback-square" style="background:${tpl.grad}">${tpl.badge}</div>
        </div>
        <div class="recent-app-title">${tpl.title}</div>
        <div class="recent-app-description">${tpl.desc}</div>
        <div class="recent-app-meta">${tpl.meta}</div>
      `;
      card.addEventListener("click", () => {
        el("styleSelect").value = tpl.style;
        el("aspectSelect").value = tpl.aspect;
        el("addRawBtn").click();
      });
      grid.appendChild(card);
    });
    return;
  }

  filtered.forEach((j, idx) => {
    const card = document.createElement("div");
    card.className = "recent-app-card";
    const rep = j.report || {};
    const thumbHtml = j.thumbnail_url
      ? `<img src="${resolveApiUrl(j.thumbnail_url)}" alt="" />`
      : `<div class="fallback-square" style="background:${FALLBACK_GRADIENTS[idx % FALLBACK_GRADIENTS.length]}">Ai</div>`;
    const metaText = rep.final_duration
      ? `${rep.final_duration}s · ${rep.aspect_ratio || ""} · ${(j.style_key || "").replace("_", " ")}`
      : `${j.status || "queued"}`;
    const descText = rep.director_summary || j.stage || "AiCUT video edit";

    card.innerHTML = `
      <button type="button" class="card-del-btn" title="Delete edit">✕</button>
      <div class="recent-app-thumbnail">${thumbHtml}</div>
      <div class="recent-app-title">${j.title || j.job_id}</div>
      <div class="recent-app-description">${descText}</div>
      <div class="recent-app-meta">${metaText}</div>
    `;

    card.querySelector(".card-del-btn")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      await apiFetch(`/api/jobs/${j.job_id}`, { method: "DELETE" });
      loadHistory();
    });

    card.addEventListener("click", async () => {
      const r = await apiFetch(`/api/jobs/${j.job_id}`);
      if (!r.ok) return;
      const full = await r.json();
      if (full.status === "completed") {
        showResult(full);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (full.status === "draft_ready" || full.status === "preparing") {
        window.location.href = `/studio?project=${encodeURIComponent(full.job_id)}`;
      } else if (full.status === "processing" || full.status === "queued") {
        startPolling(full.job_id);
      }
    });
    grid.appendChild(card);
  });
}

async function loadHistory() {
  const grid = el("historyGrid");
  if (grid && !state.allJobs.length) {
    grid.innerHTML = Array.from({ length: 4 }, () => `<div class="skeleton-card" aria-hidden="true"></div>`).join("");
  }
  try {
    const res = await apiFetch("/api/jobs");
    if (res.status === 401) return;
    if (!res.ok) return;
    const data = await res.json();
    state.allJobs = data.jobs || [];
    renderGalleryCards();
  } catch (err) {
    console.warn(err);
  }
}

/* LIVE PLAYABLE STYLE REFERENCE GALLERY */
async function cloneShowcaseById(refId) {
  try {
    el("refChipRow")?.classList.remove("hidden");
    if (el("refFileName")) el("refFileName").textContent = "Cloning showcase...";
    if (el("refAnalyzeStatus")) el("refAnalyzeStatus").textContent = "Applying DNA...";

    const res = await apiFetch(`/api/showcases/${refId}/clone`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Could not clone style");

    const sc = data.showcase || {};
    state.refFile = null;
    state.refCacheId = data.reference_cache_id;
    el("refFileName").textContent = `${sc.title || refId} (${sc.platform || "Reference"})`;
    renderDna(data.dna);

    // Sync composer & Pro toggles to match cloned showcase authentically
    if (sc.style_key && el("styleSelect")) el("styleSelect").value = sc.style_key;
    if (sc.aspect_ratio && el("aspectSelect")) el("aspectSelect").value = sc.aspect_ratio;
    if (sc.caption_font && el("optCaptionFont")) el("optCaptionFont").value = sc.caption_font;
    if (sc.captions_mode && el("optCaptionsMode")) el("optCaptionsMode").value = sc.captions_mode;
    if (sc.caption_theme && el("optCaptionTheme")) el("optCaptionTheme").value = sc.caption_theme;
    if (sc.caption_word_pace && el("optCaptionWordPace")) el("optCaptionWordPace").value = sc.caption_word_pace;
    if (sc.framing_mode && el("optFramingMode")) el("optFramingMode").value = sc.framing_mode;
    if (sc.transition && el("optTransition")) el("optTransition").value = sc.transition;
    if (sc.color_preset && el("optColorPreset")) el("optColorPreset").value = sc.color_preset;
    if (el("optHookBanner")) el("optHookBanner").value = sc.hook_banner || "";
    if (el("optTopTopicBanner")) el("optTopTopicBanner").value = sc.top_topic_banner || "";
    if (el("optFilmGrain")) el("optFilmGrain").checked = Boolean(sc.film_grain);
    if (el("optProgressBar")) el("optProgressBar").checked = Boolean(sc.progress_bar);
    if (el("optOledPop")) el("optOledPop").checked = sc.oled_pop !== false;
    if (el("optSfxEnabled")) el("optSfxEnabled").checked = sc.sfx_enabled !== false;

    document.querySelectorAll(".preset-nav").forEach((n) => {
      n.classList.toggle("active", n.dataset.style === sc.style_key);
    });

    // Attach matched built-in soundtrack automatically if no user track is set
    if (sc.recommended_music_id && !state.musicFile && !state.musicLibraryId) {
      await loadMusicLibrary();
      const recTrack = state.musicLibrary.find((t) => t.id === sc.recommended_music_id);
      if (recTrack) {
        attachMusicLibraryTrack(recTrack);
      }
    }
    syncAttachmentsVisibility();
    el("rawDropzone")?.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (err) {
    showError(err.message);
  }
}

function renderShowcaseCards() {
  const grid = el("showcaseGrid");
  if (!grid) return;
  const filtered = state.showcases.filter((sc) => {
    if (state.showcaseFilter === "all") return true;
    if (sc.category === state.showcaseFilter) return true;
    if (state.showcaseFilter === "landscape") return sc.aspect_ratio === "16:9" || sc.aspect_ratio === "4:5";
    return sc.aspect_ratio === state.showcaseFilter;
  });
  grid.innerHTML = "";
  if (!filtered.length) {
    grid.innerHTML = `<p class="muted" style="grid-column: 1 / -1;">Generating playable style references...</p>`;
    return;
  }

  filtered.forEach((sc) => {
    const card = document.createElement("div");
    card.className = "sc-card";
    const dna = sc.dna || {};
    const cutsMeta = dna.avg_shot_duration ? `${dna.avg_shot_duration}s/cut` : sc.badge;
    const capMeta = (sc.caption_theme || sc.captions_mode || "").replace(/_/g, " ");
    const frameTag = sc.framing_mode && sc.framing_mode !== "smart_fill" ? ` · ${sc.framing_mode.replace(/_/g, " ")}` : "";
    card.innerHTML = `
      <div class="sc-video-box" title="Hover to preview motion · Click Watch for audio">
        <video src="${resolveApiUrl(sc.video_url)}" poster="${resolveApiUrl(sc.thumbnail_url)}" muted loop playsinline preload="none"></video>
        <span class="sc-badge-tl">${sc.badge || sc.aspect_ratio}</span>
        <span class="sc-platform-br">${sc.platform}</span>
        <button type="button" class="sc-watch-btn">▶ Watch</button>
      </div>
      <div class="sc-body">
        <div class="sc-title">${sc.title}</div>
        <p class="sc-desc">${sc.description || ""}</p>
        <div class="sc-actions-row">
          <span class="mono-meta">${cutsMeta} · ${capMeta}${frameTag}</span>
          <button type="button" class="cta-spark-btn compact-cta sc-clone-btn">Clone Style ★</button>
        </div>
      </div>
    `;
    const vidBox = card.querySelector(".sc-video-box");
    const vid = card.querySelector("video");
    vidBox?.addEventListener("mouseenter", () => vid?.play().catch(() => {}));
    vidBox?.addEventListener("mouseleave", () => {
      if (vid) {
        vid.pause();
        vid.currentTime = 0;
      }
    });
    const openWatch = (e) => {
      e.stopPropagation();
      state.modalShowcaseId = sc.id;
      el("scModalTitle").textContent = `${sc.title} — ${sc.platform}`;
      el("scModalDesc").textContent = `${sc.description} (${dna.cuts_per_minute || 0} cuts/min · ${dna.target_lufs || -14} LUFS)`;
      const mv = el("showcaseModalVideo");
      mv.src = resolveApiUrl(sc.video_url);
      mv.load();
      el("showcasePlayerModal").classList.remove("hidden");
      mv.play().catch(() => {});
    };
    card.querySelector(".sc-watch-btn")?.addEventListener("click", openWatch);
    vidBox?.addEventListener("click", openWatch);
    card.querySelector(".sc-clone-btn")?.addEventListener("click", () => cloneShowcaseById(sc.id));
    grid.appendChild(card);
  });
}

async function loadStylePresets() {
  try {
    const res = await apiFetch("/api/styles");
    if (!res.ok) return;
    const data = await res.json();
    state.stylePresets = data.styles || {};
    applyStylePresetToControls(el("styleSelect")?.value || "viral_short");
  } catch (err) {
    console.warn("Styles catalog error:", err);
  }
}

async function loadShowcases() {
  const grid = el("showcaseGrid");
  if (grid && !state.showcases.length) {
    grid.innerHTML = Array.from({ length: 4 }, () => `<div class="skeleton-card" aria-hidden="true"></div>`).join("");
  }
  try {
    const res = await apiFetch("/api/showcases");
    if (!res.ok) return;
    const data = await res.json();
    state.showcases = data.showcases || [];
    renderShowcaseCards();
  } catch (err) {
    console.warn("Showcases load error:", err);
  }
}

/* MUSIC API BROWSER & SOUNDTRACK ATTACHMENT */
function attachMusicLibraryTrack(track) {
  state.musicFile = null;
  state.musicLibraryId = track.id;
  el("musicFileName").textContent = `${track.title} (${track.creator || "Audio"})`;
  el("musicChipRow").classList.remove("hidden");
  syncAttachmentsVisibility();
}

function renderMusicTracks(tracks, isSearchList = false) {
  const list = el("musicTracksList");
  if (!list) return;
  list.innerHTML = "";
  if (!tracks.length) {
    list.innerHTML = `<p class="muted" style="padding: 12px 0;">${isSearchList ? "No tracks matched your query. Try 'upbeat', 'lofi', or 'cinematic'." : "No tracks available yet."}</p>`;
    return;
  }

  tracks.forEach((tr) => {
    const row = document.createElement("div");
    row.className = "music-track-row";
    const durStr = formatDuration(Number(tr.duration_sec || 30));
    const isSelected = state.musicLibraryId === tr.id;
    row.innerHTML = `
      <div class="music-track-info">
        <div class="music-track-title" title="${tr.title}">${tr.title}</div>
        <div class="music-track-meta">${tr.creator || "Studio"} · ${tr.genre || tr.source} · ${durStr} · ${tr.license || "CC"}</div>
      </div>
      <div class="music-track-btns">
        <button type="button" class="btn-subtle compact-btn music-prev-btn">▶ Preview</button>
        <button type="button" class="cta-spark-btn compact-cta music-use-btn">${isSelected ? "Attached ✓" : "Use Track ♪"}</button>
      </div>
    `;

    row.querySelector(".music-prev-btn")?.addEventListener("click", () => {
      const audioUrl = tr.audio_url || tr.preview_url;
      if (!audioUrl) return;
      el("musicPreviewBar").classList.remove("hidden");
      el("musicPreviewLabel").textContent = `Previewing: ${tr.title} — ${tr.creator || ""}`;
      const pa = el("musicPreviewAudio");
      pa.src = resolveApiUrl(audioUrl);
      pa.load();
      pa.play().catch(() => {});
    });

    const useBtn = row.querySelector(".music-use-btn");
    useBtn?.addEventListener("click", async () => {
      if (tr.cached || tr.source === "builtin") {
        attachMusicLibraryTrack(tr);
        closeMusicModal();
        return;
      }
      useBtn.disabled = true;
      useBtn.textContent = "Caching...";
      try {
        const res = await apiFetch("/api/music/select", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: tr.id,
            url: tr.download_url || tr.preview_url,
            title: tr.title,
            creator: tr.creator,
            license: tr.license,
            genre: tr.genre,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Track download failed");
        attachMusicLibraryTrack(data.track);
        await loadMusicLibrary();
        closeMusicModal();
      } catch (err) {
        useBtn.disabled = false;
        useBtn.textContent = "Use Track ♪";
        alert(err.message);
      }
    });

    list.appendChild(row);
  });
}

async function loadMusicLibrary() {
  try {
    const res = await apiFetch("/api/music/library");
    if (!res.ok) return [];
    const data = await res.json();
    state.musicLibrary = data.tracks || [];
    return state.musicLibrary;
  } catch {
    return [];
  }
}

async function searchMusicApiQuery(q) {
  const list = el("musicTracksList");
  if (list) list.innerHTML = `<p class="muted" style="padding: 12px 0;">Searching Openverse &amp; iTunes music APIs...</p>`;
  try {
    const res = await apiFetch(`/api/music/search?q=${encodeURIComponent(q || "upbeat")}`);
    const data = await res.json();
    state.musicSearchResults = data.tracks || [];
    renderMusicTracks(state.musicSearchResults, true);
  } catch {
    if (list) list.innerHTML = `<p class="muted" style="padding: 12px 0;">Could not reach online music API right now. Studio Beats tab works offline.</p>`;
  }
}

async function openMusicModal() {
  el("musicModal").classList.remove("hidden");
  await loadMusicLibrary();
  setMusicTab(state.activeMusicTab || "builtin");
}

function closeMusicModal() {
  const pa = el("musicPreviewAudio");
  if (pa) {
    pa.pause();
    pa.removeAttribute("src");
  }
  el("musicPreviewBar")?.classList.add("hidden");
  el("musicModal").classList.add("hidden");
}

function setMusicTab(tab) {
  state.activeMusicTab = tab;
  document.querySelectorAll("#musicSourceTabs .filter-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.mtab === tab);
  });
  const isApi = tab === "api";
  el("musicApiSearchRow")?.classList.toggle("hidden", !isApi);
  el("musicQuickTags")?.classList.toggle("hidden", !isApi);
  if (isApi) {
    if (state.musicSearchResults.length) renderMusicTracks(state.musicSearchResults, true);
    else searchMusicApiQuery(el("musicSearchInput")?.value.trim() || "upbeat electronic");
  } else {
    renderMusicTracks(state.musicLibrary, false);
  }
}

async function initStudioAuthSession() {
  if (!window.AiCUTApi) return;
  await window.AiCUTApi.loadConfig(false);
  const user = await window.AiCUTApi.getCurrentUser();
  if (!user || !user.id) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    return;
  }
  state.currentUser = user;
  const chip = el("studioUserChip");
  const outBtn = el("studioSignOutBtn");
  const tierUp = String(user.plan_tier || "free").toUpperCase();
  const displayName = user.full_name || user.email || "Creator";
  if (el("sidebarAvatarInitial")) el("sidebarAvatarInitial").textContent = displayName.charAt(0).toUpperCase() || "A";
  if (el("sidebarAccountName")) el("sidebarAccountName").textContent = displayName;
  if (el("sidebarAccountTier")) el("sidebarAccountTier").textContent = tierUp;
  if (chip) {
    chip.textContent = `${user.email} · ${tierUp}`;
    chip.classList.remove("hidden");
  }
  if (outBtn) {
    outBtn.classList.remove("hidden");
    outBtn.addEventListener("click", async () => {
      await window.AiCUTApi.logout();
      window.location.href = "/login";
    });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  initStudioAuthSession();
  checkHealth();
  loadStylePresets();
  loadHistory();
  loadShowcases();
  loadMusicLibrary();

  // Spotlight hover effect on workbench cards
  document.querySelectorAll(".spotlight-card").forEach((card) => {
    card.addEventListener("mousemove", (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${e.clientX - r.left}px`);
      card.style.setProperty("--my", `${e.clientY - r.top}px`);
    });
  });

  // Sync currently playing cut highlight & playhead scrubber during video playback
  const videoEl = el("resultVideo");
  videoEl?.addEventListener("timeupdate", () => {
    const t = videoEl.currentTime || 0;
    const totalDur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : 0;
    if (el("timelinePlayheadTc")) el("timelinePlayheadTc").textContent = `${t.toFixed(1)}s`;
    if (el("timelinePlayhead") && totalDur > 0) {
      el("timelinePlayhead").style.left = `${Math.min(100, (t / totalDur) * 100).toFixed(2)}%`;
    }
    const rows = el("cutsList")?.querySelectorAll(".cut-item") || [];
    const blocks = el("timelineStrip")?.querySelectorAll(".strip-seg") || [];
    let blockIdx = 0;
    state.activeCutWindows.forEach((win, i) => {
      const isPlaying = state.currentCompareSource === "edited" && win.enabled !== false && t >= win.startAt && t < win.endAt;
      rows[i]?.classList.toggle("playing", isPlaying);
      if (win.enabled !== false) {
        blocks[blockIdx]?.classList.toggle("active", isPlaying);
        blockIdx++;
      }
    });
  });

  el("timelineScrubWrap")?.addEventListener("click", (e) => {
    if (!videoEl || !Number.isFinite(videoEl.duration) || videoEl.duration <= 0) return;
    const rect = el("timelineScrubWrap").getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    if (state.currentCompareSource !== "edited") setCompareSource("edited");
    videoEl.currentTime = ratio * videoEl.duration;
  });

  const markLookDirty = () => {
    state.cutsDirty = true;
    el("applyCutsBar")?.classList.remove("hidden");
    window.dispatchEvent(new CustomEvent("aicut:cutsChanged", { detail: { label: "Update look / transition" } }));
  };
  el("wbLookGrade")?.addEventListener("change", (e) => {
    applyLiveVideoLookPreview(e.target.value, false);
    markLookDirty();
  });
  el("wbLookTrans")?.addEventListener("change", markLookDirty);
  el("wbLookGrain")?.addEventListener("change", markLookDirty);

  el("snapFrameBtn")?.addEventListener("click", () => {
    if (!videoEl || !videoEl.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (videoEl.style.filter && videoEl.style.filter !== "none") {
      ctx.filter = videoEl.style.filter;
    }
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `${state.currentJobId || "aicut"}_frame_${(videoEl.currentTime || 0).toFixed(1)}s.png`;
    a.click();
  });

  // Simple / Pro Studio toggle & Pro drawer controls
  const setProDrawerOpen = (open) => {
    el("proOptionsDrawer")?.classList.toggle("hidden", !open);
    if (el("proDrawerChevron")) el("proDrawerChevron").textContent = open ? "▴" : "▾";
    document.querySelectorAll("#studioLevelToggle .mode-seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === (open ? "pro" : "simple"));
    });
  };
  document.querySelectorAll("#studioLevelToggle .mode-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.studioMode = btn.dataset.mode || "simple";
      setProDrawerOpen(state.studioMode === "pro");
    });
  });
  el("toggleProDrawerBtn")?.addEventListener("click", () => {
    const isHidden = el("proOptionsDrawer")?.classList.contains("hidden");
    setProDrawerOpen(Boolean(isHidden));
  });

  // Live range readout labels
  const bindSlider = (inputId, outId, fmt) => {
    const inp = el(inputId);
    const out = el(outId);
    if (!inp || !out) return;
    const sync = () => { out.textContent = fmt(Number(inp.value)); };
    inp.addEventListener("input", sync);
    sync();
  };
  bindSlider("optCaptionScale", "valCapScale", (v) => `${v.toFixed(2).replace(/\.?0+$/, "")}x`);
  bindSlider("optBrightOffset", "valBright", (v) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2)));
  bindSlider("optContrastMult", "valContrast", (v) => `${v.toFixed(2)}x`);
  bindSlider("optSatMult", "valSat", (v) => `${v.toFixed(2)}x`);

  el("resetProOptsBtn")?.addEventListener("click", () => {
    if (el("optRemoveSilence")) el("optRemoveSilence").checked = true;
    if (el("optRemoveRetakes")) el("optRemoveRetakes").checked = true;
    if (el("optDynamicZoom")) el("optDynamicZoom").checked = true;
    if (el("optVoiceCleanup")) el("optVoiceCleanup").checked = true;
    if (el("optSfxEnabled")) el("optSfxEnabled").checked = true;
    if (el("optSmartFaceCrop")) el("optSmartFaceCrop").checked = true;
    if (el("optSmartMotion")) el("optSmartMotion").checked = true;
    if (el("optSpeedRamp")) el("optSpeedRamp").checked = true;
    if (el("optOledPop")) el("optOledPop").checked = true;
    if (el("optFilmGrain")) el("optFilmGrain").checked = false;
    if (el("optProgressBar")) el("optProgressBar").checked = false;
    if (el("optLoopEnding")) el("optLoopEnding").checked = false;
    if (el("optDedupClips")) el("optDedupClips").checked = true;
    if (el("optAutoArrange")) el("optAutoArrange").checked = true;
    if (el("optBeatSync")) el("optBeatSync").checked = true;
    if (el("optAsrModel")) el("optAsrModel").value = "auto";
    if (el("optAsrLang")) el("optAsrLang").value = "auto";
    if (el("optDenoiseAudio")) el("optDenoiseAudio").checked = false;
    el("optSilenceTightness").value = "balanced";
    el("optZoomStrength").value = "medium";
    el("optCaptionsMode").value = "auto";
    if (el("optCaptionTheme")) el("optCaptionTheme").value = "auto";
    if (el("optCaptionWordPace")) el("optCaptionWordPace").value = "auto";
    if (el("optCaptionFont")) el("optCaptionFont").value = "auto";
    if (el("optFramingMode")) el("optFramingMode").value = "auto";
    el("optCaptionPos").value = "bottom";
    el("optTransition").value = "auto";
    el("optColorPreset").value = "auto";
    el("optTargetLufs").value = "auto";
    el("optHookBanner").value = "";
    if (el("optTopTopicBanner")) el("optTopTopicBanner").value = "";
    el("optCaptionScale").value = "1.0";
    el("optBrightOffset").value = "0";
    el("optContrastMult").value = "1.0";
    el("optSatMult").value = "1.0";
    ["optCaptionScale", "optBrightOffset", "optContrastMult", "optSatMult"].forEach((id) =>
      el(id)?.dispatchEvent(new Event("input"))
    );
    applyStylePresetToControls(el("styleSelect")?.value || "viral_short");
    updateGuidedAndEstimate();
  });

  el("styleSelect")?.addEventListener("change", () => {
    const sk = el("styleSelect").value;
    document.querySelectorAll(".preset-nav").forEach((n) => {
      n.classList.toggle("active", n.dataset.style === sk);
    });
    applyStylePresetToControls(sk);
    updateGuidedAndEstimate();
  });

  ["aspectSelect", "durationSelect", "optCaptionsMode", "customPrompt"].forEach((id) => {
    el(id)?.addEventListener("change", updateGuidedAndEstimate);
    el(id)?.addEventListener("input", updateGuidedAndEstimate);
  });
  updateGuidedAndEstimate();

  // Clip Inspector & Trim modal handlers
  const inspVid = el("inspectorVideo");
  el("closeClipModalBtn")?.addEventListener("click", closeClipInspector);
  el("closeClipBackdrop")?.addEventListener("click", closeClipInspector);
  el("setInNowBtn")?.addEventListener("click", () => {
    if (inspVid) el("clipTrimStartInput").value = Number(inspVid.currentTime || 0).toFixed(1);
  });
  el("setOutNowBtn")?.addEventListener("click", () => {
    if (inspVid) el("clipTrimEndInput").value = Number(inspVid.currentTime || 0).toFixed(1);
  });
  el("resetClipTrimBtn")?.addEventListener("click", () => {
    el("clipTrimStartInput").value = "0";
    el("clipTrimEndInput").value = "0";
    el("clipRoleSelect").value = "auto";
    el("clipMutedChk").checked = false;
  });
  el("saveClipTrimBtn")?.addEventListener("click", () => {
    const f = state.rawFiles[state.inspectingClipIdx];
    if (f) {
      const cfg = getClipConfig(f);
      cfg.trim_start = Math.max(0, Number(el("clipTrimStartInput").value) || 0);
      const rawEnd = Math.max(0, Number(el("clipTrimEndInput").value) || 0);
      cfg.trim_end = rawEnd > 0 && rawEnd <= cfg.trim_start + 0.35 ? 0 : rawEnd;
      cfg.role = el("clipRoleSelect").value || "auto";
      cfg.muted = Boolean(el("clipMutedChk").checked);
      renderRawClips();
    }
    closeClipInspector();
  });

  // Workbench preview toolbar (A/B Compare, Safe Zones, Speed, Editable Cuts Render)
  document.querySelectorAll(".ab-tab").forEach((btn) => {
    btn.addEventListener("click", () => setCompareSource(btn.dataset.source || "edited"));
  });
  el("rawCompareSelect")?.addEventListener("change", () => setCompareSource("raw"));
  el("safeZoneToggleBtn")?.addEventListener("click", () => {
    state.safeZonesOn = !state.safeZonesOn;
    el("safeZoneOverlay")?.classList.toggle("hidden", !state.safeZonesOn);
    el("safeZoneToggleBtn")?.classList.toggle("is-on", state.safeZonesOn);
  });
  document.querySelectorAll(".spd-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".spd-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.playbackSpeed = Number(btn.dataset.speed || 1);
      if (videoEl) videoEl.playbackRate = state.playbackSpeed;
    });
  });
  el("enableAllCutsBtn")?.addEventListener("click", () => {
    if (!state.editableCuts.length) return;
    state.editableCuts.forEach((c) => { c.enabled = true; });
    state.cutsDirty = true;
    renderEditableCuts({});
  });
  el("applyCutsBtn")?.addEventListener("click", applyCustomCutsRender);

  // Expose Studio bridge cleanly for modular ES controllers (history, timeline, player, copilot)
  window.__aicut = {
    state,
    el,
    renderEditableCuts,
    applyLiveVideoLookPreview,
    setCompareSource,
    exportSelectedEdl,
    showResult,
    startPolling,
    stopRenderWaveform,
    loadHistory,
    showError,
    gatherStudioOptions,
    updateGuidedAndEstimate,
  };

  // Sidebar collapse/expand
  const setSidebarCollapsed = (collapsed) => {
    el("sidebar").classList.toggle("collapsed", collapsed);
    el("expandSidebarBtn").classList.toggle("hidden", !collapsed);
  };
  el("toggleSidebarBtn").addEventListener("click", () => setSidebarCollapsed(true));
  el("expandSidebarBtn").addEventListener("click", () => setSidebarCollapsed(false));

  // Navigation
  el("navNewEdit").addEventListener("click", () => showView("home"));
  el("navHomeBrand").addEventListener("click", (e) => {
    e.preventDefault();
    showView("home");
  });
  el("backToHomeBtn").addEventListener("click", () => showView("home"));
  el("navMyEdits").addEventListener("click", () => {
    showView("home");
    el("gallerySection").scrollIntoView({ behavior: "smooth" });
  });
  el("navStyleDna").addEventListener("click", () => {
    showView("home");
    el("showcaseSection")?.scrollIntoView({ behavior: "smooth" });
  });

  document.querySelectorAll(".preset-nav").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".preset-nav").forEach((n) => n.classList.remove("active"));
      btn.classList.add("active");
      el("styleSelect").value = btn.dataset.style;
      applyStylePresetToControls(btn.dataset.style);
      updateGuidedAndEstimate();
      showView("home");
    });
  });

  // Dropzone + attach buttons
  const dropZone = el("rawDropzone");
  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("drag-over");
  });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("drag-over");
    if (e.dataTransfer?.files?.length) addRawFiles(e.dataTransfer.files);
  });

  el("clearRawBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    state.rawFiles = [];
    renderRawClips();
  });

  el("addRawBtn").addEventListener("click", () => el("rawInput").click());
  el("rawInput").addEventListener("change", () => {
    if (el("rawInput").files?.length) addRawFiles(el("rawInput").files);
    el("rawInput").value = "";
  });

  el("addRefBtn").addEventListener("click", () => el("refInput").click());
  el("refInput").addEventListener("change", () => {
    if (el("refInput").files?.length) handleReferenceSelected(el("refInput").files);
    el("refInput").value = "";
  });
  el("clearRefBtn").addEventListener("click", clearReference);

  el("addMusicBtn").addEventListener("click", openMusicModal);
  el("uploadLocalMusicBtn")?.addEventListener("click", () => {
    closeMusicModal();
    el("musicInput").click();
  });
  el("closeMusicModalBtn")?.addEventListener("click", closeMusicModal);
  el("closeMusicBackdrop")?.addEventListener("click", closeMusicModal);
  document.querySelectorAll("#musicSourceTabs .filter-tab").forEach((t) => {
    t.addEventListener("click", () => setMusicTab(t.dataset.mtab || "builtin"));
  });
  el("musicSearchSubmitBtn")?.addEventListener("click", () => {
    searchMusicApiQuery(el("musicSearchInput").value.trim());
  });
  el("musicSearchInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      searchMusicApiQuery(el("musicSearchInput").value.trim());
    }
  });
  document.querySelectorAll("#musicQuickTags .tweak-chip").forEach((c) => {
    c.addEventListener("click", () => {
      el("musicSearchInput").value = c.dataset.mq || "";
      searchMusicApiQuery(c.dataset.mq || "");
    });
  });

  // Showcase player modal handlers
  const closeShowcaseModal = () => {
    const mv = el("showcaseModalVideo");
    if (mv) {
      mv.pause();
      mv.removeAttribute("src");
    }
    el("showcasePlayerModal")?.classList.add("hidden");
  };
  el("closeShowcaseModalBtn")?.addEventListener("click", closeShowcaseModal);
  el("closeShowcaseBackdrop")?.addEventListener("click", closeShowcaseModal);
  el("scModalCloneBtn")?.addEventListener("click", async () => {
    const id = state.modalShowcaseId;
    closeShowcaseModal();
    if (id) await cloneShowcaseById(id);
  });
  document.querySelectorAll("#showcaseFilterBar .filter-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll("#showcaseFilterBar .filter-tab").forEach((b) => b.classList.remove("active"));
      tab.classList.add("active");
      state.showcaseFilter = tab.dataset.sfilter || "all";
      renderShowcaseCards();
    });
  });

  el("musicInput").addEventListener("change", () => {
    const f = el("musicInput").files?.[0];
    if (!f) return;
    state.musicFile = f;
    state.musicLibraryId = "";
    el("musicFileName").textContent = f.name;
    el("musicChipRow").classList.remove("hidden");
    syncAttachmentsVisibility();
  });
  el("clearMusicBtn").addEventListener("click", () => {
    state.musicFile = null;
    state.musicLibraryId = "";
    el("musicInput").value = "";
    el("musicChipRow").classList.add("hidden");
    syncAttachmentsVisibility();
  });

  // Feature chips
  document.querySelectorAll(".feature-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (chip.id === "chipCloneRef") {
        el("refInput").click();
        return;
      }
      if (chip.dataset.style) {
        el("styleSelect").value = chip.dataset.style;
        document.querySelectorAll(".preset-nav").forEach((n) => {
          n.classList.toggle("active", n.dataset.style === chip.dataset.style);
        });
        applyStylePresetToControls(chip.dataset.style);
      }
      if (chip.dataset.aspect) {
        el("aspectSelect").value = chip.dataset.aspect;
        document.querySelectorAll("#composerAspectPills .aspect-pill").forEach((p) => {
          p.classList.toggle("active", p.dataset.aspect === chip.dataset.aspect);
        });
      }
      if (chip.dataset.dur) el("durationSelect").value = chip.dataset.dur;
      if (chip.dataset.prompt) el("customPrompt").value = chip.dataset.prompt;
      updateGuidedAndEstimate();
    });
  });

  // Quick tweak chips in Re-Edit
  document.querySelectorAll(".tweak-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      el("reeditPrompt").value = chip.dataset.tweak || "";
    });
  });

  // Filter tabs
  document.querySelectorAll("#filterBar .filter-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll("#filterBar .filter-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      state.galleryFilter = tab.dataset.filter;
      renderGalleryCards();
    });
  });

  el("editForm").addEventListener("submit", submitEdit);
  el("reeditBtn").addEventListener("click", triggerReedit);
  el("refreshHistoryBtn").addEventListener("click", loadHistory);
  el("refreshGalleryBtn").addEventListener("click", loadHistory);

  // Settings modal
  const openModal = () => el("settingsModal").classList.remove("hidden");
  const closeModal = () => el("settingsModal").classList.add("hidden");
  el("openSettingsBtn").addEventListener("click", openModal);
  el("topSettingsBtn").addEventListener("click", openModal);
  el("openApiKeyIconBtn").addEventListener("click", openModal);
  el("sidebarEngineCard").addEventListener("click", openModal);
  el("navInfoBtn").addEventListener("click", openModal);
  el("closeSettingsBtn").addEventListener("click", closeModal);
  el("closeSettingsBackdrop").addEventListener("click", closeModal);

  // URL preset & live-showcase clone deep-linking (/studio?style=... or /studio?clone=...)
  const params = new URLSearchParams(window.location.search);
  const preStyle = params.get("style");
  const preClone = params.get("clone");
  if (preStyle && el("styleSelect").querySelector(`option[value="${preStyle}"]`)) {
    el("styleSelect").value = preStyle;
    document.querySelectorAll(".preset-nav").forEach((n) => {
      n.classList.toggle("active", n.dataset.style === preStyle);
    });
    applyStylePresetToControls(preStyle);
    updateGuidedAndEstimate();
  }
  if (preClone) {
    cloneShowcaseById(preClone);
  }

  const selectPresetCmd = (sk, aspect = "auto") => {
    el("styleSelect").value = sk;
    if (aspect) el("aspectSelect").value = aspect;
    document.querySelectorAll(".preset-nav").forEach((n) => n.classList.toggle("active", n.dataset.style === sk));
    applyStylePresetToControls(sk);
    updateGuidedAndEstimate();
    showView("home");
  };

  // Raycast-style Ctrl+K Command Palette
  const studioCommands = [
    { label: "Attach Raw Video Clips", sub: "Upload", action: () => el("rawInput").click() },
    { label: "Upload Reference Edited Video", sub: "Style DNA", action: () => el("refInput").click() },
    { label: "Attach Background Music", sub: "Audio", action: () => el("musicInput").click() },
    { label: "Toggle Pro Studio Controls Drawer", sub: "Studio", action: () => el("toggleProDrawerBtn")?.click() },
    { label: "Toggle 9:16 Safe-Zone Guides", sub: "Workbench", action: () => el("safeZoneToggleBtn")?.click() },
    { label: "Export .SRT Captions", sub: "Export", action: () => el("downloadSrtBtn")?.click() },
    { label: "Export DaVinci / Premiere FCPXML", sub: "Export", action: () => el("downloadXmlBtn")?.click() },
    { label: "Style: Viral Short-Form (9:16)", sub: "Preset", action: () => selectPresetCmd("viral_short", "9:16") },
    { label: "Style: Hormozi Black-Pill Kinetic (9:16)", sub: "Preset", action: () => selectPresetCmd("hormozi_pill", "9:16") },
    { label: "Style: Dark Luxury Editorial (9:16)", sub: "Preset", action: () => selectPresetCmd("dark_luxury", "9:16") },
    { label: "Style: 2.5D Docu Thriller Letterbox (9:16)", sub: "Preset", action: () => selectPresetCmd("docu_thriller", "9:16") },
    { label: "Style: Scrapbook Creator Explainer (9:16)", sub: "Preset", action: () => selectPresetCmd("scrapbook_edu", "9:16") },
    { label: "Style: Blur-Canvas Story Recap (9:16)", sub: "Preset", action: () => selectPresetCmd("blur_recap", "9:16") },
    { label: "Style: Velocity Flash Beat-Sync (9:16)", sub: "Preset", action: () => selectPresetCmd("velocity_fx", "9:16") },
    { label: "Style: Aesthetic Soft Mini-Vlog (9:16)", sub: "Preset", action: () => selectPresetCmd("aesthetic_vlog", "9:16") },
    { label: "Style: Macro ASMR Tactile Cuts (9:16)", sub: "Preset", action: () => selectPresetCmd("asmr_macro", "9:16") },
    { label: "Style: Clean Talking Head (16:9)", sub: "Preset", action: () => selectPresetCmd("talking_head", "16:9") },
    { label: "Style: Cinematic Montage (16:9)", sub: "Preset", action: () => selectPresetCmd("cinematic", "16:9") },
    { label: "Style: UGC / Product Ad (9:16)", sub: "Preset", action: () => selectPresetCmd("ugc_ad", "9:16") },
    { label: "Open AI Director Key Settings", sub: "Config", action: openModal },
    { label: "Go to Product Homepage (/)", sub: "Navigate", action: () => (window.location.href = "/") },
  ];

  const cmdModal = el("cmdPalette");
  const cmdInput = el("cmdSearchInput");
  const cmdList = el("cmdResults");
  let cmdSel = 0;

  const renderCommands = (q = "") => {
    const filtered = studioCommands.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()));
    cmdSel = Math.min(cmdSel, Math.max(0, filtered.length - 1));
    cmdList.innerHTML = "";
    filtered.forEach((cmd, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `cmd-item${idx === cmdSel ? " selected" : ""}`;
      btn.innerHTML = `<span>${cmd.label}</span><span class="sub">${cmd.sub}</span>`;
      btn.addEventListener("click", () => {
        closeCmd();
        cmd.action();
      });
      cmdList.appendChild(btn);
    });
    return filtered;
  };

  const openCmd = () => {
    cmdModal.classList.remove("hidden");
    cmdInput.value = "";
    cmdSel = 0;
    renderCommands();
    cmdInput.focus();
  };
  const closeCmd = () => cmdModal.classList.add("hidden");

  el("openStudioCmdBtn")?.addEventListener("click", openCmd);
  el("cmdBackdrop")?.addEventListener("click", closeCmd);
  cmdInput?.addEventListener("input", () => {
    cmdSel = 0;
    renderCommands(cmdInput.value);
  });

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      cmdModal.classList.contains("hidden") ? openCmd() : closeCmd();
    } else if (!cmdModal.classList.contains("hidden")) {
      const filtered = studioCommands.filter((c) => c.label.toLowerCase().includes(cmdInput.value.toLowerCase()));
      if (e.key === "Escape") closeCmd();
      else if (e.key === "ArrowDown") {
        e.preventDefault();
        cmdSel = Math.min(filtered.length - 1, cmdSel + 1);
        renderCommands(cmdInput.value);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        cmdSel = Math.max(0, cmdSel - 1);
        renderCommands(cmdInput.value);
      } else if (e.key === "Enter" && filtered[cmdSel]) {
        e.preventDefault();
        closeCmd();
        filtered[cmdSel].action();
      }
    }
  });

  el("saveKeyBtn").addEventListener("click", async () => {
    const gKey = el("geminiKeyInput").value.trim();
    const fsKey = el("freesoundKeyInput") ? el("freesoundKeyInput").value.trim() : "";
    const payload = {};
    if (gKey) payload.gemini_api_key = gKey;
    if (fsKey) payload.freesound_api_key = fsKey;
    await apiFetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    el("geminiKeyInput").value = "";
    if (el("freesoundKeyInput")) el("freesoundKeyInput").value = "";
    await checkHealth();
    closeModal();
  });

  el("clearKeyBtn").addEventListener("click", async () => {
    await apiFetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gemini_api_key: "", freesound_api_key: "" }),
    });
    el("geminiKeyInput").value = "";
    if (el("freesoundKeyInput")) el("freesoundKeyInput").value = "";
    await checkHealth();
    closeModal();
  });
});
