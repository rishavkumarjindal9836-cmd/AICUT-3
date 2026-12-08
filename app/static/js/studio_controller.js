import { TimelineHistory } from "./history.js";
import { AiCUTLivePreviewEngine, applyLiveCustomizerPatch } from "./live_preview.js";

const studioFetch = (url, opts) => (window.AiCUTApi ? window.AiCUTApi.apiFetch(url, opts) : fetch(url, opts));
import { StudioPlayerController } from "./player.js";
import { renderMultiTrackTimeline, snapPlayheadToEdges } from "./timeline.js";
import { showToast } from "./toasts.js";

const history = new TimelineHistory(60);
let timelineZoom = 1.0;
let magneticSnap = true;
let selectedSegIdx = 0;
let proposedAiDiff = null; // { diff, proposed_edl }
let playerCtrl = null;
let draftLiveEngine = null;
let studioLiveEngine = null;
let suppressHistoryPush = false;
let draftVariantsLoadedFor = "";
let draftVariantsInFlight = false;
let activeDraftVariantId = "high_retention";
let activeWbVariantId = "";
let draftVariantsById = {};
let wbVariantsById = {};

const el = (id) => document.getElementById(id);

function cloneCutsSnapshot() {
  const api = window.__aicut;
  if (!api) return null;
  return {
    cuts: JSON.parse(JSON.stringify(api.state.editableCuts || [])),
    lookGrade: el("wbLookGrade")?.value || "vibrant",
    lookTrans: el("wbLookTrans")?.value || "hard_cut",
    lookGrain: Boolean(el("wbLookGrain")?.checked),
  };
}

function updateUndoRedoButtons() {
  if (el("undoBtn")) el("undoBtn").disabled = !history.canUndo();
  if (el("redoBtn")) el("redoBtn").disabled = !history.canRedo();
  if (el("zoomLevelLabel")) el("zoomLevelLabel").textContent = `${timelineZoom.toFixed(1)}x`;
  if (el("snapToggleBtn")) el("snapToggleBtn").classList.toggle("active", magneticSnap);
}

function pushCurrentSnapshot(label = "Timeline change") {
  if (suppressHistoryPush) return;
  const snap = cloneCutsSnapshot();
  if (snap) {
    history.push(snap, label);
    updateUndoRedoButtons();
  }
}

function restoreSnapshotEntry(entry) {
  const api = window.__aicut;
  if (!entry || !api) return;
  const { snapshot } = entry;
  suppressHistoryPush = true;
  try {
    api.state.editableCuts = JSON.parse(JSON.stringify(snapshot.cuts || []));
    api.state.cutsDirty = true;
    if (el("wbLookGrade") && snapshot.lookGrade) {
      el("wbLookGrade").value = snapshot.lookGrade;
      api.applyLiveVideoLookPreview(snapshot.lookGrade, false);
    }
    if (el("wbLookTrans") && snapshot.lookTrans) el("wbLookTrans").value = snapshot.lookTrans;
    if (el("wbLookGrain") && typeof snapshot.lookGrain === "boolean") el("wbLookGrain").checked = snapshot.lookGrain;
    api.renderEditableCuts(api.state.lastReport || {});
    el("applyCutsBar")?.classList.remove("hidden");
  } finally {
    suppressHistoryPush = false;
    updateUndoRedoButtons();
  }
}

function handleUndo() {
  const entry = history.undo();
  if (!entry) return;
  restoreSnapshotEntry(entry);
  showToast(`Undid: ${entry.label || "edit"}`);
}

function handleRedo() {
  const entry = history.redo();
  if (!entry) return;
  restoreSnapshotEntry(entry);
  showToast(`Redid: ${entry.label || "edit"}`);
}

function splitAtPlayhead() {
  const api = window.__aicut;
  const videoEl = el("resultVideo");
  if (!api || !videoEl || !api.state.editableCuts.length) return;
  if (api.state.currentCompareSource === "raw") {
    showToast("Switch to Edited AI Cut or Live 540p Style to split timeline segments.", "error");
    return;
  }

  const t = Number(videoEl.currentTime || 0);
  const win = api.state.activeCutWindows.find((w) => w.enabled !== false && t > w.startAt + 0.45 && t < w.endAt - 0.45);
  if (!win) {
    showToast("Place playhead inside an active segment (at least 0.45s from edges) to split.", "info");
    return;
  }

  const idx = win.index;
  const seg = api.state.editableCuts[idx];
  if (!seg) return;

  const spd = Math.max(0.5, Number(seg.speed_factor || 1));
  const splitSrcTime = Number((Number(seg.source_start) + (t - win.startAt) * spd).toFixed(2));
  if (splitSrcTime <= seg.source_start + 0.42 || splitSrcTime >= seg.source_end - 0.42) {
    showToast("Segment piece would be shorter than 0.45s.", "info");
    return;
  }

  const fullText = String(seg.text || "").trim();
  const ratio = (splitSrcTime - seg.source_start) / Math.max(0.1, seg.source_end - seg.source_start);
  const words = fullText ? fullText.split(/\s+/) : [];
  const splitWordIdx = words.length > 1 ? Math.max(1, Math.min(words.length - 1, Math.round(words.length * ratio))) : words.length;

  const leftHalf = {
    ...JSON.parse(JSON.stringify(seg)),
    id: `${seg.id || `seg_${idx}`}_L_${Date.now().toString(36).slice(-3)}`,
    source_end: splitSrcTime,
    text: words.slice(0, splitWordIdx).join(" "),
  };
  const rightHalf = {
    ...JSON.parse(JSON.stringify(seg)),
    id: `${seg.id || `seg_${idx}`}_R_${Date.now().toString(36).slice(-3)}`,
    source_start: splitSrcTime,
    text: words.slice(splitWordIdx).join(" "),
  };

  api.state.editableCuts.splice(idx, 1, leftHalf, rightHalf);
  api.state.cutsDirty = true;
  selectedSegIdx = idx + 1;
  pushCurrentSnapshot(`Split Cut #${idx + 1}`);
  api.renderEditableCuts(api.state.lastReport || {});
  el("applyCutsBar")?.classList.remove("hidden");
  showToast(`Split Cut #${idx + 1} at ${t.toFixed(2)}s`, "success");
}

function rippleDeleteSelected() {
  const api = window.__aicut;
  if (!api || !api.state.editableCuts.length) return;
  const activeCount = api.state.editableCuts.filter((c) => c.enabled !== false).length;
  if (activeCount <= 1) {
    showToast("Keep at least one active segment on the timeline.", "error");
    return;
  }

  let targetIdx = selectedSegIdx;
  const videoEl = el("resultVideo");
  if ((targetIdx < 0 || targetIdx >= api.state.editableCuts.length) && videoEl) {
    const t = videoEl.currentTime || 0;
    const hit = api.state.activeCutWindows.find((w) => w.enabled !== false && t >= w.startAt && t <= w.endAt);
    targetIdx = hit ? hit.index : 0;
  }

  const seg = api.state.editableCuts[targetIdx];
  if (!seg || seg.enabled === false) return;

  seg.enabled = false;
  api.state.cutsDirty = true;
  pushCurrentSnapshot(`Ripple delete #${targetIdx + 1}`);
  api.renderEditableCuts(api.state.lastReport || {});
  el("applyCutsBar")?.classList.remove("hidden");
  showToast(`Ripple-deleted Cut #${targetIdx + 1} (Ctrl+Z to undo)`, "info");
}

function renderMultiTrack() {
  const api = window.__aicut;
  const container = el("multiTrackTimeline");
  const videoEl = el("resultVideo");
  if (!api || !container) return;

  const wins = api.state.activeCutWindows || [];
  const totalDur = Number.isFinite(videoEl?.duration) && videoEl.duration > 0
    ? videoEl.duration
    : (wins.filter((w) => w.enabled !== false).slice(-1)[0]?.endAt || 1);

  renderMultiTrackTimeline({
    container,
    cuts: api.state.editableCuts || [],
    activeWindows: wins,
    clipsMeta: api.state.currentJobRawClips || [],
    zoomLevel: timelineZoom,
    playheadSec: videoEl?.currentTime || 0,
    totalDuration: totalDur,
    selectedSegIdx,
    diffSummary: proposedAiDiff?.diff || null,
    onSelectSeg: (idx) => {
      selectedSegIdx = idx;
      renderMultiTrack();
    },
    onSeek: (sec) => {
      if (!videoEl) return;
      if (api.state.currentCompareSource !== "edited") api.setCompareSource("edited");
      videoEl.currentTime = sec;
      videoEl.play().catch(() => {});
    },
  });
}

async function previewAiDiff() {
  const api = window.__aicut;
  const jobId = api?.state?.currentJobId;
  if (!jobId) return;

  const btn = el("previewDiffBtn");
  if (btn) { btn.disabled = true; btn.textContent = "Computing diff..."; }

  try {
    const curEdlRes = await studioFetch(`/api/jobs/${jobId}/edl`);
    let baseEdl = curEdlRes.ok ? await curEdlRes.json() : null;
    if (baseEdl && Array.isArray(api.state.editableCuts) && api.state.editableCuts.length) {
      baseEdl.segments = api.state.editableCuts.map((c, idx) => ({
        ...(baseEdl.segments[idx] || {}),
        id: c.id || `seg_${idx}`,
        orig_index: idx,
        clip_index: Number(c.clip_index || 0),
        clip_filename: c.source_clip || "clip.mp4",
        start: Number(c.source_start || 0),
        end: Number(c.source_end || 1),
        enabled: c.enabled !== false,
        zoom_factor: Number(c.zoom_factor || 1),
        speed_factor: Number(c.speed_factor || 1),
        muted: Boolean(c.muted),
        text: String(c.text || ""),
        audio_lead_in_sec: Number(c.audio_lead_in_sec || 0),
        audio_trail_out_sec: Number(c.audio_trail_out_sec || 0),
      }));
    }

    const res = await studioFetch(`/api/jobs/${jobId}/ai-diff`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: el("reeditPrompt")?.value.trim() || "",
        style_key: el("reeditStyle")?.value || "",
        target_duration: el("reeditDur")?.value || "",
        edl: baseEdl,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "AI diff generation failed");

    proposedAiDiff = data;
    renderDiffPreviewCard(data.diff);
    renderMultiTrack();
    showToast("AI EDL diff preview ready — click Apply or Revert.", "success");
  } catch (err) {
    showToast(err.message || "Could not preview AI diff", "error");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Preview Diff"; }
  }
}

function renderDiffPreviewCard(diff) {
  const card = el("aiDiffCard");
  if (!card || !diff) return;
  const delta = Number(diff.duration_delta_sec || 0);
  const deltaSign = delta > 0 ? `+${delta}s` : `${delta}s`;
  el("aiDiffHeadline").textContent =
    `${diff.before_cuts} -> ${diff.after_cuts} cuts · ${diff.before_duration}s -> ${diff.after_duration}s (${deltaSign})`;
  el("aiDiffSummary").textContent = diff.summary || "";
  const ul = el("aiDiffList");
  if (ul) {
    ul.innerHTML = (diff.changes || []).slice(0, 8).map((c) => {
      const detail = c.detail ? ` — ${c.detail}` : (c.before !== undefined ? `: ${c.before} -> ${c.after}` : "");
      return `<li><span class="diff-kind ${c.kind}">${c.kind.replace(/_/g, " ")}</span> <strong>${c.label}</strong>${detail}</li>`;
    }).join("") || "<li>No structural cut changes proposed.</li>";
  }
  card.classList.remove("hidden");
}

function applyProposedDiff() {
  const api = window.__aicut;
  if (!proposedAiDiff?.proposed_edl || !api) return;
  const prop = proposedAiDiff.proposed_edl;

  api.state.activeProjectEdl = JSON.parse(JSON.stringify(prop));
  if (el("wbLookGrade") && prop.color_preset) {
    el("wbLookGrade").value = prop.color_preset;
    api.applyLiveVideoLookPreview(prop.color_preset, false);
  }
  if (el("wbLookTrans") && prop.transition) el("wbLookTrans").value = prop.transition;
  if (el("wbLookGrain")) el("wbLookGrain").checked = Boolean(prop.film_grain);

  api.state.cutsDirty = true;
  proposedAiDiff = null;
  el("aiDiffCard")?.classList.add("hidden");
  pushCurrentSnapshot("Apply AI EDL diff");
  api.renderEditableCuts(api.state.lastReport || {});
  el("applyCutsBar")?.classList.remove("hidden");
  if (studioLiveEngine?.active) {
    studioLiveEngine.refreshStylesOnly(api.state.activeProjectEdl);
  }
  showToast("AI diff applied to timeline — export when ready (or Ctrl+Z to revert).", "success");
}

function edlToEditableCuts(edl) {
  return (edl?.segments || []).map((s, idx) => ({
    id: s.id || `seg_${idx}`,
    orig_index: typeof s.orig_index === "number" ? s.orig_index : idx,
    clip_index: Number(s.clip_index || 0),
    clip_path: s.clip_path || "",
    source_clip: s.clip_filename || `clip_${Number(s.clip_index || 0) + 1}.mp4`,
    source_start: Number(s.start || 0),
    source_end: Number(s.end || 1),
    enabled: s.enabled !== false,
    zoom_factor: Number(s.zoom_factor || 1),
    speed_factor: Number(s.speed_factor || 1),
    motion_pan: Boolean(s.motion_pan),
    crop_cx: Number(s.crop_cx ?? 0.5),
    muted: Boolean(s.muted),
    audio_lead_in_sec: Number(s.audio_lead_in_sec || 0),
    audio_trail_out_sec: Number(s.audio_trail_out_sec || 0),
    text: String(s.text || ""),
  }));
}

function syncCustomizerControlsToEdl(edl, { barEl, capSelEl, colorSelEl, zoomSelEl, ratioPillsEl }) {
  if (!edl) return;
  const activeVid = edl.variant_id || "";
  barEl?.querySelectorAll(".lv-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.variant === activeVid);
  });
  if (capSelEl) {
    let cp = edl.captions_mode || "karaoke_bold";
    if (cp === "karaoke_bold" && edl.caption_theme === "coral_punch") cp = "kinetic_pop";
    if (capSelEl.querySelector(`option[value="${cp}"]`)) capSelEl.value = cp;
  }
  if (colorSelEl && colorSelEl.querySelector(`option[value="${edl.color_preset}"]`)) {
    colorSelEl.value = edl.color_preset;
  }
  if (zoomSelEl && zoomSelEl.querySelector(`option[value="${edl.zoom_intensity}"]`)) {
    zoomSelEl.value = edl.zoom_intensity;
  }
  ratioPillsEl?.querySelectorAll(".lc-ratio-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.aspect === edl.aspect_ratio);
  });
}

function updateDraftVariantStats(edl) {
  if (!edl) return;
  const segs = (edl.segments || []).filter((s) => s.enabled !== false);
  const jlCount = segs.filter((s) => Number(s.audio_lead_in_sec || 0) > 0 || Number(s.audio_trail_out_sec || 0) > 0).length;
  const maxJl = segs.reduce((m, s) => Math.max(m, Number(s.audio_lead_in_sec || 0), Number(s.audio_trail_out_sec || 0)), 0);
  if (el("draftStatCuts")) el("draftStatCuts").textContent = `${segs.length} cuts · ${edl.transition?.replace(/_/g, " ") || "hard cut"}`;
  if (el("draftStatDur")) el("draftStatDur").textContent = `${Number(edl.estimated_output_duration || 0).toFixed(1)}s output`;
  if (el("draftStatJL")) el("draftStatJL").textContent = jlCount ? `${maxJl.toFixed(2)}s J/L overlap` : "Tight beat cuts";
  if (el("draftStatLufs")) el("draftStatLufs").textContent = `${edl.target_lufs || -14} LUFS`;
  if (el("draftVariantSummary")) el("draftVariantSummary").textContent = edl.director_summary || edl.variant_tagline || "";
}

function selectDraftVariant(variantId) {
  const chosen = draftVariantsById[variantId];
  if (!chosen || !draftLiveEngine) return;
  activeDraftVariantId = variantId;
  syncCustomizerControlsToEdl(chosen, {
    barEl: el("draftVariantBar"),
    capSelEl: el("draftCapSelect"),
    colorSelEl: el("draftColorSelect"),
    zoomSelEl: el("draftZoomSelect"),
    ratioPillsEl: el("draftRatioPills"),
  });
  updateDraftVariantStats(chosen);
  draftLiveEngine.setEDL(chosen, { autoplay: true, resetTime: true });
}

async function fetchAiVariantsOnce(jobId, aspectRatio = "auto") {
  const res = await studioFetch("/api/ai-variants", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      job_id: jobId,
      aspect_ratio: aspectRatio || "auto",
      custom_prompt: el("customPrompt")?.value.trim() || "",
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Could not generate 4 AI style variants");
  return data;
}

async function ensureDraftVariantsLoaded(draftId, preferredAspect = "auto") {
  if (!draftId || draftVariantsLoadedFor === draftId || draftVariantsInFlight) return;
  if (window.__aicut?.state?.pollTimer) return;
  draftVariantsInFlight = true;
  el("draftLiveDeck")?.classList.remove("hidden");
  if (el("draftVariantStatus")) el("draftVariantStatus").textContent = "Transcribing once (Whisper) & building 4 live presets...";

  try {
    const data = await fetchAiVariantsOnce(draftId, preferredAspect);
    draftVariantsById = {};
    (data.variants || []).forEach((v) => {
      if (v.variant_id) draftVariantsById[v.variant_id] = v;
    });
    draftVariantsLoadedFor = draftId;
    if (el("draftVariantStatus")) {
      el("draftVariantStatus").textContent = data.cached
        ? "4 presets loaded from cache · 0 cloud credits spent"
        : `4 presets generated (${data.transcript_segments || 0} speech spans) · 0 cloud renders`;
    }
    if (window.__aicut?.state?.pollTimer || el("composerSection")?.classList.contains("hidden")) {
      return;
    }
    const firstId = draftVariantsById[activeDraftVariantId] ? activeDraftVariantId : (data.variants?.[0]?.variant_id || "high_retention");
    selectDraftVariant(firstId);
  } catch (err) {
    if (el("draftVariantStatus")) el("draftVariantStatus").textContent = err.message || "Preview unavailable";
  } finally {
    draftVariantsInFlight = false;
  }
}

async function activateWorkbenchVariant(variantId, autoplay = true) {
  const api = window.__aicut;
  const jobId = api?.state?.currentJobId;
  if (!api || !jobId) return;

  if (!wbVariantsById[variantId]) {
    try {
      showToast("Preparing 4 live AI presets from cached transcript...", "info");
      const data = await fetchAiVariantsOnce(jobId, api.state.activeProjectEdl?.aspect_ratio || "auto");
      wbVariantsById = {};
      (data.variants || []).forEach((v) => {
        if (v.variant_id) wbVariantsById[v.variant_id] = v;
      });
      api.state.variantsById = wbVariantsById;
    } catch (err) {
      showToast(err.message || "Could not load variant", "error");
      return;
    }
  }

  const chosen = wbVariantsById[variantId];
  if (!chosen) return;
  activeWbVariantId = variantId;
  api.state.activeProjectEdl = JSON.parse(JSON.stringify(chosen));
  const activeEdl = api.state.activeProjectEdl;

  api.state.editableCuts = edlToEditableCuts(activeEdl);
  api.state.cutsDirty = true;
  if (el("wbLookGrade") && activeEdl.color_preset) el("wbLookGrade").value = activeEdl.color_preset;
  if (el("wbLookTrans") && activeEdl.transition) el("wbLookTrans").value = activeEdl.transition;
  if (el("wbLookGrain")) el("wbLookGrain").checked = Boolean(activeEdl.film_grain);

  syncCustomizerControlsToEdl(activeEdl, {
    barEl: el("wbVariantBar"),
    capSelEl: el("wbCustomCaptions"),
    colorSelEl: el("wbCustomColor"),
    zoomSelEl: el("wbCustomZoom"),
    ratioPillsEl: el("wbCustomAspectPills"),
  });

  api.setCompareSource("variant_live");
  studioLiveEngine?.setEDL(activeEdl, { autoplay, resetTime: true });
  pushCurrentSnapshot(`Switch preset: ${activeEdl.variant_label || variantId}`);
  api.renderEditableCuts({ ...api.state.lastReport, transition: activeEdl.transition });
  el("applyCutsBar")?.classList.remove("hidden");
  showToast(`Switched live preview to ${activeEdl.variant_label || variantId} (0 server renders)`, "success");
}

function revertProposedDiff() {
  proposedAiDiff = null;
  el("aiDiffCard")?.classList.add("hidden");
  renderMultiTrack();
  showToast("Reverted AI diff preview.", "info");
}

async function cancelActiveExport() {
  const api = window.__aicut;
  const jobId = api?.state?.currentJobId;
  if (!jobId) return;
  try {
    await studioFetch(`/api/jobs/${jobId}/cancel`, { method: "POST" });
    showToast("Cancellation requested — stopping active worker...", "info");
  } catch {}
}

async function initDraftProjectIfPresent() {
  const api = window.__aicut;
  const params = new URLSearchParams(window.location.search);
  const draftId = params.get("project");
  const preAspect = params.get("aspect");
  if (preAspect && el("aspectSelect")?.querySelector(`option[value="${preAspect}"]`)) {
    el("aspectSelect").value = preAspect;
    syncAspectPills(preAspect);
  }
  if (!draftId || !api) return;

  api.state.draftProjectId = draftId;
  const banner = el("draftProjectBanner");
  banner?.classList.remove("hidden");

  const pollDraft = async () => {
    try {
      const res = await studioFetch(`/api/jobs/${encodeURIComponent(draftId)}`);
      if (!res.ok) return;
      const job = await res.json();
      if (el("projectTitle") && !el("projectTitle").value && job.title) {
        el("projectTitle").value = job.title;
      }
      if (job.aspect_ratio && el("aspectSelect")?.querySelector(`option[value="${job.aspect_ratio}"]`)) {
        el("aspectSelect").value = job.aspect_ratio;
        syncAspectPills(job.aspect_ratio);
      }

      if (job.status === "completed") {
        banner?.classList.add("hidden");
        el("draftLiveDeck")?.classList.add("hidden");
        api.showResult(job);
        return;
      }

      const metaText = el("draftBannerText");
      const listEl = el("draftClipsPills");
      if (metaText) metaText.textContent = job.stage || "Preparing 540p proxies...";
      if (listEl && Array.isArray(job.raw_clips) && job.raw_clips.length) {
        listEl.innerHTML = job.raw_clips.map((rc) =>
          `<span class="draft-clip-pill">✓ ${rc.filename} · ${rc.duration}s · 540p Proxy + Peaks</span>`
        ).join("");
      } else if (listEl && Array.isArray(job.clips)) {
        listEl.innerHTML = job.clips.map((c) => `<span class="draft-clip-pill">↻ ${c.filename}</span>`).join("");
      }

      if (job.status === "preparing" || job.status === "queued") {
        setTimeout(pollDraft, 900);
      } else if (job.status === "draft_ready") {
        if (metaText) metaText.textContent = "540p scrubbing proxy, waveform peaks & SHA-256 scene cache ready. Click Generate edit below!";
        api.updateGuidedAndEstimate?.(job.clips?.length || 1);
        ensureDraftVariantsLoaded(draftId, job.aspect_ratio || el("aspectSelect")?.value || "auto");
      }
    } catch {}
  };
  pollDraft();
}

function syncAspectPills(aspectVal) {
  document.querySelectorAll("#composerAspectPills .aspect-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.aspect === aspectVal);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const videoEl = el("resultVideo");
  playerCtrl = new StudioPlayerController(videoEl, {
    shuttleBadgeEl: el("shuttleHudBadge"),
    onTimeSync: (sec) => {
      if (el("timelinePlayheadTc")) el("timelinePlayheadTc").textContent = `${sec.toFixed(1)}s`;
      renderMultiTrack();
    },
  });

  // Shared 60fps Live Proxy Preview Compositors (Landing / Draft Deck / Studio Workbench)
  draftLiveEngine = new AiCUTLivePreviewEngine({
    viewportEl: el("draftLiveViewport"),
    videoEl: el("draftLiveVideo"),
    overlayRootEl: el("draftOverlayRoot"),
    captionEl: el("draftCaptionLayer"),
    hookEl: el("draftHookBanner"),
    progressFillEl: el("draftTopProgFill"),
    tintEl: el("draftTintEl"),
    grainEl: el("draftGrainEl"),
    fxEl: el("draftFxEl"),
    badgeEl: el("draftLiveBadge"),
  });

  studioLiveEngine = new AiCUTLivePreviewEngine({
    viewportEl: el("studioLiveViewport"),
    videoEl: videoEl,
    overlayRootEl: el("studioOverlayRoot"),
    captionEl: el("studioCaptionLayer"),
    hookEl: el("studioHookBanner"),
    progressFillEl: el("studioTopProgFill"),
    tintEl: el("studioTintEl"),
    grainEl: el("studioGrainEl"),
    fxEl: el("studioFxEl"),
    badgeEl: el("studioLiveBadge"),
    proxyUrlResolver: (clipIndex, edl) => {
      const resolve = (u) => (window.AiCUTApi ? window.AiCUTApi.resolveUrl(u) : u);
      const rc = (window.__aicut?.state?.currentJobRawClips || []).find((c) => Number(c.clip_index) === Number(clipIndex));
      if (rc?.proxy_url) return resolve(rc.proxy_url);
      if (rc?.sha256) return resolve(`/api/media/proxy/${rc.sha256}`);
      const jid = edl?.project_id || window.__aicut?.state?.currentJobId;
      return jid ? resolve(`/api/jobs/${encodeURIComponent(jid)}/raw/${clipIndex}?proxy=1`) : "";
    },
    onTimeUpdate: ({ outTime, totalOutDur }) => {
      if (el("timelinePlayheadTc")) el("timelinePlayheadTc").textContent = `${outTime.toFixed(1)}s`;
      if (el("mtPlayhead") && totalOutDur > 0) {
        el("mtPlayhead").style.left = `${Math.min(100, (outTime / totalOutDur) * 100).toFixed(2)}%`;
      }
    },
  });

  // Wire Draft 4-Variant Bar & Live Customizer Controls
  el("draftVariantBar")?.querySelectorAll(".lv-tab").forEach((btn) => {
    btn.addEventListener("click", () => selectDraftVariant(btn.dataset.variant));
  });
  const applyDraftCustom = (patch) => {
    const cur = draftVariantsById[activeDraftVariantId];
    if (!cur || !draftLiveEngine) return;
    applyLiveCustomizerPatch(cur, patch);
    syncCustomizerControlsToEdl(cur, {
      barEl: el("draftVariantBar"),
      capSelEl: el("draftCapSelect"),
      colorSelEl: el("draftColorSelect"),
      zoomSelEl: el("draftZoomSelect"),
      ratioPillsEl: el("draftRatioPills"),
    });
    updateDraftVariantStats(cur);
    draftLiveEngine.refreshStylesOnly(cur);
  };
  el("draftCapSelect")?.addEventListener("change", (e) => applyDraftCustom({ caption_preset: e.target.value }));
  el("draftColorSelect")?.addEventListener("change", (e) => applyDraftCustom({ color_preset: e.target.value }));
  el("draftZoomSelect")?.addEventListener("change", (e) => applyDraftCustom({ zoom_intensity: e.target.value }));
  el("draftRatioPills")?.querySelectorAll(".lc-ratio-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyDraftCustom({ aspect_ratio: btn.dataset.aspect }));
  });
  el("draftPlayPauseBtn")?.addEventListener("click", () => {
    const dv = el("draftLiveVideo");
    if (!dv) return;
    if (dv.paused) {
      dv.play().catch(() => {});
      el("draftPlayPauseBtn").textContent = "⏸ Pause Preview";
    } else {
      dv.pause();
      el("draftPlayPauseBtn").textContent = "▶ Play Live Preview";
    }
  });
  el("draftExportVariantBtn")?.addEventListener("click", () => {
    const api = window.__aicut;
    const chosen = draftVariantsById[activeDraftVariantId];
    if (api && api.state.draftProjectId && chosen) {
      api.exportSelectedEdl(api.state.draftProjectId, chosen);
    }
  });

  // Wire Workbench 4-Variant Bar & Live Customizer Controls
  el("wbVariantBar")?.querySelectorAll(".lv-tab").forEach((btn) => {
    btn.addEventListener("click", () => activateWorkbenchVariant(btn.dataset.variant, true));
  });
  const applyWbCustom = async (patch) => {
    const api = window.__aicut;
    if (!api) return;
    if (!api.state.activeProjectEdl && api.state.currentJobId) {
      try {
        const res = await studioFetch(`/api/jobs/${encodeURIComponent(api.state.currentJobId)}/edl`);
        if (res.ok) api.state.activeProjectEdl = await res.json();
      } catch {}
    }
    const edl = api.state.activeProjectEdl;
    if (!edl) return;
    applyLiveCustomizerPatch(edl, patch);
    if (el("wbLookGrade") && edl.color_preset) el("wbLookGrade").value = edl.color_preset;
    syncCustomizerControlsToEdl(edl, {
      barEl: el("wbVariantBar"),
      capSelEl: el("wbCustomCaptions"),
      colorSelEl: el("wbCustomColor"),
      zoomSelEl: el("wbCustomZoom"),
      ratioPillsEl: el("wbCustomAspectPills"),
    });
    if (!studioLiveEngine?.active) {
      api.setCompareSource("variant_live");
      studioLiveEngine?.setEDL(edl, { autoplay: false, resetTime: false });
    } else {
      studioLiveEngine.refreshStylesOnly(edl);
    }
    api.state.cutsDirty = true;
    el("applyCutsBar")?.classList.remove("hidden");
  };
  el("wbCustomCaptions")?.addEventListener("change", (e) => applyWbCustom({ caption_preset: e.target.value }));
  el("wbCustomColor")?.addEventListener("change", (e) => applyWbCustom({ color_preset: e.target.value }));
  el("wbCustomZoom")?.addEventListener("change", (e) => applyWbCustom({ zoom_intensity: e.target.value }));
  el("wbCustomAspectPills")?.querySelectorAll(".lc-ratio-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyWbCustom({ aspect_ratio: btn.dataset.aspect }));
  });

  window.addEventListener("aicut:compareChanged", (ev) => {
    const src = ev.detail?.source;
    if (src === "variant_live") {
      if (window.__aicut?.state?.activeProjectEdl) {
        studioLiveEngine?.setEDL(window.__aicut.state.activeProjectEdl, { autoplay: false, resetTime: false });
      }
    } else {
      studioLiveEngine?.setActive(false);
    }
  });

  // Aspect ratio pills inside Composer
  document.querySelectorAll("#composerAspectPills .aspect-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      const ar = pill.dataset.aspect || "auto";
      if (el("aspectSelect")) el("aspectSelect").value = ar;
      syncAspectPills(ar);
      showToast(`Output ratio: ${ar}`);
    });
  });
  el("aspectSelect")?.addEventListener("change", (e) => syncAspectPills(e.target.value));

  el("undoBtn")?.addEventListener("click", handleUndo);
  el("redoBtn")?.addEventListener("click", handleRedo);
  el("splitCutBtn")?.addEventListener("click", splitAtPlayhead);
  el("rippleDeleteBtn")?.addEventListener("click", rippleDeleteSelected);
  el("snapToggleBtn")?.addEventListener("click", () => {
    magneticSnap = !magneticSnap;
    updateUndoRedoButtons();
    showToast(`Magnetic snapping ${magneticSnap ? "enabled" : "disabled"}`);
  });
  el("zoomInBtn")?.addEventListener("click", () => {
    timelineZoom = Math.min(4.0, Number((timelineZoom + 0.5).toFixed(1)));
    updateUndoRedoButtons();
    renderMultiTrack();
  });
  el("zoomOutBtn")?.addEventListener("click", () => {
    timelineZoom = Math.max(1.0, Number((timelineZoom - 0.5).toFixed(1)));
    updateUndoRedoButtons();
    renderMultiTrack();
  });

  el("previewDiffBtn")?.addEventListener("click", previewAiDiff);
  el("applyDiffBtn")?.addEventListener("click", applyProposedDiff);
  el("revertDiffBtn")?.addEventListener("click", revertProposedDiff);
  el("cancelExportBtn")?.addEventListener("click", cancelActiveExport);

  // Magnetic snapping scrub on multi-track canvas
  el("multiTrackTimeline")?.addEventListener("click", (e) => {
    const inner = el("mtInner");
    const wins = window.__aicut?.state?.activeCutWindows || [];
    if (!inner || !videoEl || !wins.length) return;
    const rect = inner.getBoundingClientRect();
    const totalDur = Number.isFinite(videoEl.duration) && videoEl.duration > 0
      ? videoEl.duration
      : (wins.filter((w) => w.enabled !== false).slice(-1)[0]?.endAt || 1);
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    let targetSec = ratio * totalDur;
    if (magneticSnap) {
      const snapped = snapPlayheadToEdges(targetSec, wins, 0.25);
      targetSec = snapped.time;
    }
    if (window.__aicut.state.currentCompareSource === "variant_live" && studioLiveEngine?.active) {
      studioLiveEngine.seekToOutputTime(targetSec);
      videoEl.play().catch(() => {});
      renderMultiTrack();
      return;
    }
    if (window.__aicut.state.currentCompareSource !== "edited") {
      window.__aicut.setCompareSource("edited");
    }
    videoEl.currentTime = targetSec;
    renderMultiTrack();
  });

  // Sync playhead needle on multi-track during playback
  videoEl?.addEventListener("timeupdate", () => {
    if (studioLiveEngine?.active) return;
    const t = videoEl.currentTime || 0;
    const wins = window.__aicut?.state?.activeCutWindows || [];
    const totalDur = Number.isFinite(videoEl.duration) && videoEl.duration > 0
      ? videoEl.duration
      : (wins.filter((w) => w.enabled !== false).slice(-1)[0]?.endAt || 1);
    if (el("mtPlayhead") && totalDur > 0) {
      el("mtPlayhead").style.left = `${Math.min(100, (t / totalDur) * 100).toFixed(2)}%`;
    }
    const activeV = el("trackV1Lane")?.querySelectorAll(".mt-block.v1") || [];
    let bi = 0;
    wins.forEach((w) => {
      if (w.enabled === false) return;
      const on = t >= w.startAt && t < w.endAt;
      activeV[bi]?.classList.toggle("active", on);
      bi++;
    });
  });

  window.addEventListener("aicut:resultLoaded", async (ev) => {
    const rep = ev.detail?.report || {};
    const job = ev.detail?.job || {};
    if (window.__aicut) window.__aicut.state.lastReport = rep;
    proposedAiDiff = null;
    draftLiveEngine?.setActive(false);
    el("draftLiveVideo")?.pause();
    studioLiveEngine?.setActive(false);
    el("aiDiffCard")?.classList.add("hidden");
    const snap = cloneCutsSnapshot();
    if (snap) history.reset(snap, "Loaded master timeline");
    updateUndoRedoButtons();
    renderMultiTrack();

    const activeEdl = rep.edl || window.__aicut?.state?.activeProjectEdl;
    if (activeEdl) {
      if (window.__aicut) window.__aicut.state.activeProjectEdl = activeEdl;
      syncCustomizerControlsToEdl(activeEdl, {
        barEl: el("wbVariantBar"),
        capSelEl: el("wbCustomCaptions"),
        colorSelEl: el("wbCustomColor"),
        zoomSelEl: el("wbCustomZoom"),
        ratioPillsEl: el("wbCustomAspectPills"),
      });
    }
    wbVariantsById = {};
    if (job.job_id) {
      try {
        const vRes = await studioFetch(`/api/jobs/${encodeURIComponent(job.job_id)}/variants`);
        if (vRes.ok) {
          const vData = await vRes.json();
          (vData.variants || []).forEach((v) => {
            if (v.variant_id) wbVariantsById[v.variant_id] = v;
          });
          if (window.__aicut) window.__aicut.state.variantsById = wbVariantsById;
        }
      } catch {}
    }
  });

  window.addEventListener("aicut:cutsChanged", (ev) => {
    pushCurrentSnapshot(ev.detail?.label || "Cut edit");
  });

  window.addEventListener("aicut:cutsRendered", () => {
    renderMultiTrack();
    updateUndoRedoButtons();
  });

  window.addEventListener("aicut:progress", (ev) => {
    draftLiveEngine?.setActive(false);
    el("draftLiveVideo")?.pause();
    const job = ev.detail?.job;
    if (el("progressEta")) {
      const eta = job?.eta_seconds;
      el("progressEta").textContent = typeof eta === "number" && eta > 0 ? `~${eta}s ETA` : "";
    }
  });

  // Pro Keyboard Shortcuts (Space, J/K/L shuttle, S / Cmd+B split, Delete ripple, +/- zoom, Ctrl+Z / Ctrl+Shift+Z)
  window.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    const resultOpen = !el("resultView")?.classList.contains("hidden");
    if (!resultOpen) return;

    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (mod && key === "z") {
      if (isTyping) return;
      e.preventDefault();
      if (e.shiftKey) handleRedo();
      else handleUndo();
      return;
    }
    if (mod && key === "y") {
      if (isTyping) return;
      e.preventDefault();
      handleRedo();
      return;
    }
    if (mod && key === "b") {
      e.preventDefault();
      splitAtPlayhead();
      return;
    }
    if (isTyping) return;

    if (e.code === "Space") {
      e.preventDefault();
      playerCtrl.togglePlayPause();
    } else if (key === "k") {
      e.preventDefault();
      playerCtrl.pauseStop();
    } else if (key === "j") {
      e.preventDefault();
      playerCtrl.shuttleBackward();
    } else if (key === "l") {
      e.preventDefault();
      playerCtrl.shuttleForward();
    } else if (key === "s") {
      e.preventDefault();
      splitAtPlayhead();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      rippleDeleteSelected();
    } else if (e.key === "=" || e.key === "+") {
      e.preventDefault();
      timelineZoom = Math.min(4.0, Number((timelineZoom + 0.5).toFixed(1)));
      updateUndoRedoButtons();
      renderMultiTrack();
    } else if (e.key === "-") {
      e.preventDefault();
      timelineZoom = Math.max(1.0, Number((timelineZoom - 0.5).toFixed(1)));
      updateUndoRedoButtons();
      renderMultiTrack();
    }
  });

  initDraftProjectIfPresent();
});
