import { AiCUTLivePreviewEngine, applyLiveCustomizerPatch } from "/static/js/live_preview.js";

const HERO_MODES = {
  high_retention: {
    badge: "Tight Cuts · 1.4s Avg",
    cut: "1.4s",
    zoom: "1.15x",
    lufs: "-13.5 LUFS",
    aspect: "9:16",
    prompt: "Tight auto-editor silence cuts, ease-out hook punch zoom & word-by-word karaoke captions.",
    words: ["DROP", "SILENCE", "PUNCH", "IN", "HOOKS"],
    hue: "#6C5CE7",
    accent: "#FFC837",
    pSilence: "auto-editor · Tight",
    pSilenceSub: "-3.4s dead air removed",
    pZoom: "Ease-Out · 1.15x",
    pZoomSub: "Spring hook punch-in",
    pCaptions: "Karaoke · Vibrant",
    pCaptionsSub: "Active word highlight",
    pAudio: "-13.5 LUFS · Duck",
    pAudioSub: "pedalboard vocal EQ",
    kfs: ["◆ 1.00x → 1.15x ease-out", "◆ +14% Vibrant LUT", "◆ Edge Snap On"],
  },
  clean_docu: {
    badge: "J/L Overlaps · 0.35s",
    cut: "4.8s",
    zoom: "1.05x",
    lufs: "-14.0 LUFS",
    aspect: "16:9",
    prompt: "Smooth 0.35s J/L audio overlaps, gentle Ken Burns motion & minimal lower-third notes.",
    words: ["SMOOTH", "AUDIO", "FLOW", "KEN", "BURNS"],
    hue: "#38BDF8",
    accent: "#9BE8FF",
    pSilence: "Natural Breath Flow",
    pSilenceSub: "0.55s gentle trim",
    pZoom: "0.35s J/L Overlap",
    pZoomSub: "Slow 1.05x Ken Burns",
    pCaptions: "Lower-Third · Clean",
    pCaptionsSub: "Minimal phrase notes",
    pAudio: "-14.0 LUFS · Studio",
    pAudioSub: "High-pass + compression",
    kfs: ["◆ 1.00x → 1.05x ease-in-out", "◆ 0.35s J/L Overlap", "◆ Lower-Third Safe"],
  },
  cinematic_look: {
    badge: "Warm Film · Dissolves",
    cut: "3.6s",
    zoom: "1.06x",
    lufs: "-14.5 LUFS",
    aspect: "16:9",
    prompt: "Warm high-contrast film grade, cross-dissolve transitions & wide clean subtitles.",
    words: ["WARM", "FILMIC", "GRADE", "CROSS", "FADE"],
    hue: "#F59E0B",
    accent: "#F8FAFC",
    pSilence: "Measured Scenic Pacing",
    pSilenceSub: "Cross-dissolve blends",
    pZoom: "Slow Film Dolly 1.06x",
    pZoomSub: "0.25s audio trails",
    pCaptions: "Wide Clean · Serif",
    pCaptionsSub: "Warm contrast + grain",
    pAudio: "-14.5 LUFS · Warm",
    pAudioSub: "Rich room ambience",
    kfs: ["◆ 1.00x → 1.06x glide", "◆ Warm Film + 35mm Grain", "◆ Cross-Dissolve"],
  },
  fast_dynamic: {
    badge: "Scene-Beat · Flash",
    cut: "1.1s",
    zoom: "1.16x",
    lufs: "-13.2 LUFS",
    aspect: "9:16",
    prompt: "Rapid scene-aligned cuts, flash transitions & center-stage kinetic pop typography.",
    words: ["RAPID", "BEAT", "SCENE", "CUT", "POP"],
    hue: "#FF6B6B",
    accent: "#FF6B6B",
    pSilence: "PySceneDetect · Beat",
    pSilenceSub: "1.08x rhythmic energy",
    pZoom: "Spring Punch · 1.16x",
    pZoomSub: "Flash transition FX",
    pCaptions: "Kinetic Center · Pop",
    pCaptionsSub: "Duo Anton punch type",
    pAudio: "-13.2 LUFS · Punch",
    pAudioSub: "SFX transients + duck",
    kfs: ["◆ 1.02x → 1.16x spring", "◆ Flash WhiteFX Cut", "◆ Beat Sync Aligned"],
  },
};

const WORKFLOW_SCENES = [
  {
    title: "01 · Multi-Clip Smart Ingest",
    badge: "NORMALIZED",
    html: `
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>founder_raw_take.mov (4K VFR)</span><code>14:22 · 30fps CFR ✓</code></div>
        <div class="scene-meter-bar"><i style="width:100%"></i></div>
      </div>
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>studio_broll_macro.mp4 (No audio)</span><code>01:12 · Silent bridged ✓</code></div>
        <div class="scene-meter-bar"><i style="width:92%"></i></div>
      </div>
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>ref_viral_style.mp4 (Reference)</span><code>00:38 · Queued for DNA ✓</code></div>
        <div class="scene-meter-bar"><i style="width:86%"></i></div>
      </div>
    `,
  },
  {
    title: "02 · Reference Style DNA Extractor",
    badge: "DNA LOCKED",
    html: `
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>Shot Cut Cadence (scdet)</span><code>1.2s avg · 37.5 cuts/min</code></div>
        <div class="scene-meter-bar"><i style="width:94%"></i></div>
      </div>
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>Visual Tone Profile (signalstats)</span><code>Contrast +12% · Sat +16%</code></div>
        <div class="scene-meter-bar"><i style="width:78%"></i></div>
      </div>
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>Audio Target Energy (ebur128)</span><code>-13.5 LUFS · 9:16 Vertical</code></div>
        <div class="scene-meter-bar"><i style="width:88%"></i></div>
      </div>
    `,
  },
  {
    title: "03 · AI Edit Director & Retake Cut",
    badge: "12 CUTS SELECTED",
    html: `
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>Silence &amp; Dead Air Stripped</span><code>-42.6s removed cleanly</code></div>
        <div class="scene-meter-bar"><i style="width:84%"></i></div>
      </div>
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>False-Start Retakes Dropped</span><code>3 stumbled intros cut</code></div>
        <div class="scene-meter-bar"><i style="width:91%"></i></div>
      </div>
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>Hook &amp; B-Roll Sequencing</span><code>0:54 high-retention arc</code></div>
        <div class="scene-meter-bar"><i style="width:96%"></i></div>
      </div>
    `,
  },
  {
    title: "04 · Synced Captions & Broadcast Master",
    badge: "READY MP4",
    html: `
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>Word-Highlighted ASS Subtitles</span><code>Active focus synced ✓</code></div>
        <div class="scene-meter-bar"><i style="width:100%"></i></div>
      </div>
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>Music Sidechain Auto-Ducking</span><code>Ducked -12dB under voice ✓</code></div>
        <div class="scene-meter-bar"><i style="width:89%"></i></div>
      </div>
      <div class="scene-card-row" style="flex-direction:column;align-items:stretch">
        <div style="display:flex;justify-content:space-between"><span>Exported Master Video</span><code>final_edit.mp4 · Faststart ✓</code></div>
        <div class="scene-meter-bar"><i style="width:100%"></i></div>
      </div>
    `,
  },
];

let activeMode = "high_retention";
let tick = 0;
let landingVariantsById = {};
let heroLiveEngine = null;

function syncLandingCustomizerControls(edl) {
  if (!edl) return;
  const capSel = document.getElementById("landingCapSelect");
  const colSel = document.getElementById("landingColorSelect");
  const zoomSel = document.getElementById("landingZoomSelect");
  if (capSel) {
    let capVal = edl.captions_mode || "karaoke_bold";
    if (capVal === "karaoke_bold" && edl.caption_theme === "coral_punch") capVal = "kinetic_pop";
    if (capSel.querySelector(`option[value="${capVal}"]`)) capSel.value = capVal;
  }
  if (colSel && colSel.querySelector(`option[value="${edl.color_preset}"]`)) {
    colSel.value = edl.color_preset;
  }
  if (zoomSel && zoomSel.querySelector(`option[value="${edl.zoom_intensity}"]`)) {
    zoomSel.value = edl.zoom_intensity;
  }
  document.querySelectorAll("#landingRatioPills .lc-ratio-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.aspect === edl.aspect_ratio);
  });
}

function applyHeroMode(key) {
  activeMode = HERO_MODES[key] ? key : "high_retention";
  const m = HERO_MODES[activeMode];
  document.getElementById("heroQueueBadge").textContent = m.badge;
  document.getElementById("floatCut").textContent = m.cut;
  document.getElementById("floatZoom").textContent = m.zoom;
  document.getElementById("floatLufs").textContent = m.lufs;
  document.getElementById("insPrompt").textContent = m.prompt;

  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt("paramSilence", m.pSilence);
  setTxt("paramSilenceSub", m.pSilenceSub);
  setTxt("paramZoom", m.pZoom);
  setTxt("paramZoomSub", m.pZoomSub);
  setTxt("paramCaptions", m.pCaptions);
  setTxt("paramCaptionsSub", m.pCaptionsSub);
  setTxt("paramAudio", m.pAudio);
  setTxt("paramAudioSub", m.pAudioSub);
  const kfLane = document.getElementById("heroKfLane");
  if (kfLane && Array.isArray(m.kfs)) {
    kfLane.innerHTML = m.kfs.map((k) => `<span class="kf-chip">${k}</span>`).join("");
  }

  const activeEdl = landingVariantsById[activeMode];
  if (activeEdl && heroLiveEngine) {
    syncLandingCustomizerControls(activeEdl);
    heroLiveEngine.setEDL(activeEdl, { autoplay: true, resetTime: false });
  }
}

// 1. 60fps Starfield + Shooting Light Beams Canvas
function startStarfield() {
  const canvas = document.getElementById("starfieldCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  const resize = () => {
    canvas.width = canvas.offsetWidth;
    canvas.height = canvas.offsetHeight;
  };
  resize();
  window.addEventListener("resize", resize);

  const stars = Array.from({ length: 85 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: Math.random() * 1.3 + 0.3,
    a: Math.random() * 0.6 + 0.15,
    s: Math.random() * 0.00025 + 0.00008,
  }));

  const beams = [
    { x: 0.15, y: 0.18, len: 140, speed: 0.006, offset: 0 },
    { x: 0.68, y: 0.1, len: 170, speed: 0.005, offset: 1.7 },
    { x: 0.42, y: 0.32, len: 120, speed: 0.007, offset: 3.1 },
  ];

  const draw = (now) => {
    const t = now * 0.001;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle architectural grid on Dark Studio canvas
    ctx.strokeStyle = "rgba(255, 255, 255, 0.032)";
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 72) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 72) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Subtle Electric Violet & Coral bokeh sparks
    for (const s of stars) {
      s.y -= s.s;
      if (s.y < 0) s.y = 1;
      const flicker = s.a * 0.45 + Math.sin(t * 2 + s.x * 10) * 0.08;
      ctx.fillStyle = s.x > 0.5
        ? `rgba(108, 92, 231, ${Math.max(0.05, flicker)})`
        : `rgba(255, 107, 107, ${Math.max(0.04, flicker * 0.8)})`;
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, s.r * 1.15, 0, Math.PI * 2);
      ctx.fill();
    }

    // Diagonal Electric Violet shooting beams
    for (const b of beams) {
      const cycle = (t * 0.25 + b.offset) % 1;
      if (cycle < 0.55) {
        const p = cycle / 0.55;
        const sx = (b.x + p * 0.28) * w;
        const sy = (b.y + p * 0.22) * h;
        const ex = sx - b.len * 0.8;
        const ey = sy - b.len * 0.55;
        const grad = ctx.createLinearGradient(sx, sy, ex, ey);
        grad.addColorStop(0, "rgba(108, 92, 231, 0.6)");
        grad.addColorStop(1, "rgba(108, 92, 231, 0)");
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      }
    }

    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

// 2. Live Sweeping Playhead + Live Preview Canvas + Audio Waveform
function startStudioSimulation() {
  const pCanvas = document.getElementById("heroPreviewCanvas");
  const wCanvas = document.getElementById("heroWaveCanvas");
  const playhead = document.getElementById("nlePlayhead");
  const capLane = document.getElementById("heroCapLane");
  const tc = document.getElementById("heroTimecode");
  const cutRows = document.querySelectorAll("#heroCutQueue .cl-row");
  const agentLines = document.querySelectorAll("#agentFeed .af-line");

  if (!wCanvas) return;
  const wctx = wCanvas.getContext("2d");

  const loop = () => {
    tick++;
    const t = tick * 0.03;
    const m = HERO_MODES[activeMode] || HERO_MODES.high_retention;

    // Sweep NLE playhead across track
    const progress = (tick % 240) / 240;
    if (playhead) {
      playhead.style.left = `calc(32px + ${progress * 88}%)`;
    }

    // Highlight active cut row in sync with playhead
    const activeRowIdx = progress < 0.28 ? 0 : progress < 0.62 ? 2 : 3;
    cutRows.forEach((r, idx) => r.classList.toggle("active", idx === activeRowIdx));

    // Animate agent log pulse
    const agIdx = Math.floor(tick / 55) % agentLines.length;
    agentLines.forEach((l, i) => l.classList.toggle("on", i === agIdx));

    // Animate word-by-word caption highlight
    const wordIdx = Math.floor(tick / 24) % m.words.length;
    if (capLane) {
      capLane.querySelectorAll(".nc").forEach((el, i) => {
        el.textContent = m.words[i % m.words.length];
        el.classList.toggle("on", i === wordIdx);
      });
    }

    // Timecode fallback when real proxy video is buffered or paused
    if (tc && !heroLiveEngine?.active) {
      const s = Math.floor(tick / 30) % 60;
      const f = tick % 30;
      tc.textContent = `00:00:${String(s).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
    }

    // Waveform track canvas
    wctx.clearRect(0, 0, wCanvas.width, wCanvas.height);
    for (let x = 0; x < wCanvas.width; x += 5) {
      const hVal = 4 + Math.abs(Math.sin(x * 0.08 + t) * Math.cos(x * 0.03)) * 18;
      const activePos = progress * wCanvas.width;
      wctx.fillStyle = x < activePos ? m.hue : "rgba(24, 24, 36, 0.16)";
      wctx.fillRect(x, (wCanvas.height - hVal) / 2, 3, hVal);
    }

    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

async function setupLandingLiveDemo() {
  const viewportEl = document.getElementById("heroLiveViewport");
  const videoEl = document.getElementById("heroLiveVideo");
  const tcEl = document.getElementById("heroTimecode");
  if (!viewportEl || !videoEl) return;

  heroLiveEngine = new AiCUTLivePreviewEngine({
    viewportEl,
    videoEl,
    overlayRootEl: document.getElementById("heroOverlayRoot"),
    captionEl: document.getElementById("heroCaptionLayer"),
    hookEl: document.getElementById("heroHookBanner"),
    progressFillEl: document.getElementById("heroTopProgFill"),
    tintEl: document.getElementById("heroTintEl"),
    grainEl: document.getElementById("heroGrainEl"),
    fxEl: document.getElementById("heroFxEl"),
    badgeEl: document.getElementById("heroLiveBadge"),
    onTimeUpdate: ({ outTime }) => {
      if (!tcEl) return;
      const s = Math.floor(outTime);
      const f = Math.floor((outTime - s) * 30);
      tcEl.textContent = `00:00:${String(s).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
    },
  });

  const applyCustom = (patch) => {
    const cur = landingVariantsById[activeMode];
    if (!cur || !heroLiveEngine) return;
    applyLiveCustomizerPatch(cur, patch);
    syncLandingCustomizerControls(cur);
    heroLiveEngine.refreshStylesOnly(cur);
    const capEl = document.getElementById("paramCaptions");
    if (capEl) capEl.textContent = `${(cur.captions_mode || "karaoke").replace(/_/g, " ")} · ${(cur.color_preset || "vibrant").replace(/_/g, " ")}`;
    const zmEl = document.getElementById("paramZoom");
    if (zmEl && patch.zoom_intensity) zmEl.textContent = `Zoom: ${patch.zoom_intensity}`;
  };

  document.getElementById("landingCapSelect")?.addEventListener("change", (e) => applyCustom({ caption_preset: e.target.value }));
  document.getElementById("landingColorSelect")?.addEventListener("change", (e) => applyCustom({ color_preset: e.target.value }));
  document.getElementById("landingZoomSelect")?.addEventListener("change", (e) => applyCustom({ zoom_intensity: e.target.value }));
  document.querySelectorAll("#landingRatioPills .lc-ratio-btn[data-aspect]").forEach((btn) => {
    btn.addEventListener("click", () => applyCustom({ aspect_ratio: btn.dataset.aspect }));
  });
  const sndBtn = document.getElementById("heroSoundToggleBtn");
  sndBtn?.addEventListener("click", () => {
    const nextMuted = !(videoEl.dataset.userMuted === "true");
    videoEl.dataset.userMuted = nextMuted ? "true" : "false";
    videoEl.muted = nextMuted;
    sndBtn.textContent = nextMuted ? "🔇 Mute" : "🔊 Sound";
    if (!nextMuted) videoEl.play().catch(() => {});
  });

  try {
    const fetchFn = window.AiCUTApi ? window.AiCUTApi.apiFetch : fetch;
    const res = await fetchFn("/api/demo/variants");
    if (!res.ok) return;
    const bundle = await res.json();
    (bundle.variants || []).forEach((v) => {
      if (v.variant_id) landingVariantsById[v.variant_id] = v;
    });
    const first = landingVariantsById[activeMode] || (bundle.variants || [])[0];
    if (first) {
      syncLandingCustomizerControls(first);
      heroLiveEngine.setEDL(first, { autoplay: true, resetTime: true });
    }
  } catch {}
}

let activeWfStep = -1;
let mouseTiltX = 0;
let mouseTiltY = 0;

// 3. Mouse-reactive 3D parallax + Spotlight cards
function setupInteractiveDepth() {
  const stage = document.getElementById("showcase");
  if (stage) {
    stage.addEventListener("mousemove", (e) => {
      if (e.target.closest(".win-topbar")) {
        mouseTiltX = 0;
        mouseTiltY = 0;
        return;
      }
      const r = stage.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width - 0.5;
      const ny = (e.clientY - r.top) / r.height - 0.5;
      mouseTiltX = -ny * 4;
      mouseTiltY = nx * 3.5;
    });
    stage.addEventListener("mouseleave", () => {
      mouseTiltX = 0;
      mouseTiltY = 0;
    });
  }

  document.querySelectorAll(".spotlight-card").forEach((card) => {
    card.addEventListener("mousemove", (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${e.clientX - r.left}px`);
      card.style.setProperty("--my", `${e.clientY - r.top}px`);
    });
  });
}

// 4. Workflow Visual Scene Switcher + Scroll Choreography Engine
function renderWorkflowScene(idx) {
  if (idx === activeWfStep) return;
  activeWfStep = idx;
  const s = WORKFLOW_SCENES[idx] || WORKFLOW_SCENES[0];
  document.getElementById("wfSceneTitle").textContent = s.title;
  document.getElementById("wfSceneBadge").textContent = s.badge;
  const body = document.getElementById("wfSceneBody");
  body.innerHTML = s.html;
  body.style.animation = "none";
  void body.offsetHeight;
  body.style.animation = "sceneSwap 0.35s cubic-bezier(0.16, 1, 0.3, 1)";

  document.querySelectorAll("#workflowSteps .wf-btn").forEach((b, i) => {
    b.classList.toggle("active", i === idx);
  });
}

function setupWorkflowSteps() {
  renderWorkflowScene(0);
  const track = document.querySelector(".wf-scroll-track");
  document.querySelectorAll("#workflowSteps .wf-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.step);
      renderWorkflowScene(idx);
      if (track && window.innerWidth > 860) {
        const trackTop = track.getBoundingClientRect().top + window.scrollY;
        const maxRange = Math.max(1, track.offsetHeight - window.innerHeight);
        const targetPos = trackTop + (idx / 3.2) * maxRange;
        window.scrollTo({ top: targetPos, behavior: "smooth" });
      }
    });
  });
}

function startScrollChoreography() {
  const scrollBar = document.getElementById("scrollProgressBar");
  const heroCopy = document.querySelector(".hero-copy");
  const tilt = document.getElementById("tiltStage");
  const floatCard = document.getElementById("floatingDnaCard");
  const wfTrack = document.querySelector(".wf-scroll-track");
  const wfSpine = document.getElementById("wfSpineFill");
  const horizons = document.querySelectorAll(".horizon-divider");

  // Silky smooth inertia for discrete mouse-wheel ticks on desktop
  let wheelTarget = window.scrollY;
  let wheelActive = false;

  window.addEventListener(
    "wheel",
    (e) => {
      const modal = document.getElementById("cmdPalette");
      if (e.ctrlKey || (modal && !modal.classList.contains("hidden"))) return;
      // Only smooth discrete wheel steps (>= 25px) so touchpads stay 100% native
      if (Math.abs(e.deltaY) >= 25 || e.deltaMode === 1) {
        e.preventDefault();
        const delta = e.deltaMode === 1 ? e.deltaY * 38 : e.deltaY;
        if (!wheelActive) {
          wheelTarget = window.scrollY;
          wheelActive = true;
        }
        const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        wheelTarget = Math.min(maxScroll, Math.max(0, wheelTarget + delta));
      } else {
        wheelActive = false;
      }
    },
    { passive: false }
  );

  // Stop wheel override immediately on scrollbar drag, touch, or key navigation
  const cancelWheelEase = () => {
    wheelActive = false;
  };
  window.addEventListener("touchstart", cancelWheelEase, { passive: true });
  window.addEventListener("mousedown", cancelWheelEase);
  window.addEventListener("keydown", (e) => {
    if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(e.key)) {
      cancelWheelEase();
    }
  });

  let smoothY = window.scrollY;
  let lastTiltStr = "";
  let lastBarPct = "";

  const tickScroll = () => {
    if (wheelActive) {
      const cur = window.scrollY;
      const next = cur + (wheelTarget - cur) * 0.14;
      if (Math.abs(wheelTarget - cur) < 0.6) {
        window.scrollTo(0, wheelTarget);
        wheelActive = false;
      } else {
        window.scrollTo(0, next);
      }
    }

    smoothY += (window.scrollY - smoothY) * 0.16;
    const maxDoc = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const totalP = Math.min(1, Math.max(0, smoothY / maxDoc));

    if (scrollBar) {
      const pctStr = `${(totalP * 100).toFixed(2)}%`;
      if (pctStr !== lastBarPct) {
        lastBarPct = pctStr;
        scrollBar.style.width = pctStr;
      }
    }

    // 1. Hero 3D Un-Tilt + Copy Recede
    const heroP = Math.min(1, Math.max(0, smoothY / 440));
    if (heroCopy) {
      heroCopy.style.opacity = String((1 - heroP * 0.85).toFixed(3));
      heroCopy.style.transform = `translate3d(0, ${(-heroP * 26).toFixed(1)}px, 0) scale(${(1 - heroP * 0.03).toFixed(4)})`;
    }
    if (tilt) {
      const rx = 15 - heroP * 15 + mouseTiltX * (1 - heroP * 0.5);
      const ry = mouseTiltY * (1 - heroP * 0.5);
      const sc = 0.96 + heroP * 0.045;
      const tiltStr = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(${sc.toFixed(4)})`;
      if (tiltStr !== lastTiltStr) {
        lastTiltStr = tiltStr;
        tilt.style.transform = tiltStr;
      }
    }
    if (floatCard) {
      floatCard.style.transform = `translateY(${(-heroP * 28).toFixed(1)}px)`;
    }

    // 2. Horizon Beams Expanding on Viewport Enter
    const vh = window.innerHeight;
    horizons.forEach((h) => {
      const rect = h.getBoundingClientRect();
      const centerDist = Math.abs(rect.top - vh * 0.55) / (vh * 0.7);
      const focus = Math.max(0, 1 - centerDist);
      const beam = h.querySelector(".hd-beam");
      if (beam) {
        beam.style.setProperty("--beam-scale", (0.45 + focus * 0.72).toFixed(3));
        beam.style.setProperty("--beam-opacity", (0.28 + focus * 0.72).toFixed(3));
      }
    });

    // 3. Sticky Scroll Storytelling Step Sync (#workflow)
    if (wfTrack && window.innerWidth > 860) {
      const rect = wfTrack.getBoundingClientRect();
      const scrollSpan = Math.max(1, wfTrack.offsetHeight - vh);
      const wfP = Math.min(1, Math.max(0, -rect.top / scrollSpan));
      if (wfSpine) {
        wfSpine.style.transform = `scaleY(${(0.12 + wfP * 0.88).toFixed(3)})`;
      }
      if (rect.top < vh * 0.45 && rect.bottom > vh * 0.35) {
        const stepIdx = Math.min(3, Math.floor(wfP * 3.99));
        renderWorkflowScene(stepIdx);
      }
    }

    requestAnimationFrame(tickScroll);
  };
  requestAnimationFrame(tickScroll);
}

// Bento kinetic word cycler
setInterval(() => {
  const box = document.getElementById("bentoKineticWords");
  if (!box) return;
  const spans = box.querySelectorAll("span");
  const idx = Math.floor(tick / 35) % spans.length;
  spans.forEach((s, i) => s.classList.toggle("lit", i === idx));
}, 550);

function setupReveals() {
  const items = document.querySelectorAll(".reveal");
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("visible");
          io.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.08 }
  );
  items.forEach((el) => io.observe(el));
}

function setupPricingToggle() {
  document.querySelectorAll("#billingToggle .bt-opt").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#billingToggle .bt-opt").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const plan = btn.dataset.plan;
      document.querySelectorAll("[data-monthly]").forEach((node) => {
        node.textContent = plan === "yearly" ? node.dataset.yearly : node.dataset.monthly;
      });
    });
  });
}

const COMMANDS = [
  { label: "Open AiCUT Studio", sub: "Upload raw clips & edit", action: () => (location.href = "/studio") },
  { label: "Clone: Hormozi Black-Pill Kinetic (9:16)", sub: "Live Recipe", action: () => (location.href = "/studio?clone=hormozi_black_pill") },
  { label: "Clone: 2.5D Docu Thriller Letterbox", sub: "Live Recipe", action: () => (location.href = "/studio?clone=docu_thriller_25d") },
  { label: "Clone: Dark Luxury Editorial Noir", sub: "Live Recipe", action: () => (location.href = "/studio?clone=dark_luxury_editorial") },
  { label: "Clone: Blur-Canvas Story Recap", sub: "Live Recipe", action: () => (location.href = "/studio?clone=blur_recap_story") },
  { label: "Clone: Aesthetic Soft Mini-Vlog", sub: "Live Recipe", action: () => (location.href = "/studio?clone=aesthetic_mini_vlog") },
  { label: "Start Viral Short-Form Edit (9:16)", sub: "Preset", action: () => (location.href = "/studio?style=viral_short") },
  { label: "Start Clean Talking Head Edit", sub: "Preset", action: () => (location.href = "/studio?style=talking_head") },
  { label: "Start Cinematic Montage", sub: "Preset", action: () => (location.href = "/studio?style=cinematic") },
  { label: "Jump to Live Recipes Showcase", sub: "Section", action: () => document.getElementById("presets")?.scrollIntoView({ behavior: "smooth" }) },
  { label: "Jump to Workflow", sub: "Section", action: () => document.getElementById("workflow")?.scrollIntoView({ behavior: "smooth" }) },
  { label: "Jump to Pricing", sub: "Section", action: () => document.getElementById("pricing")?.scrollIntoView({ behavior: "smooth" }) },
];

let landingShowcases = [];
let landingFilter = "all";

function renderLandingShowcases() {
  const grid = document.getElementById("landingShowcaseGrid");
  if (!grid || !landingShowcases.length) return;
  const items = landingShowcases.filter((sc) => {
    if (landingFilter === "all") return true;
    if (sc.category === landingFilter) return true;
    if (landingFilter === "landscape") return sc.aspect_ratio === "16:9" || sc.aspect_ratio === "4:5";
    return sc.aspect_ratio === landingFilter;
  });
  grid.innerHTML = "";
  items.forEach((sc) => {
    const dna = sc.dna || {};
    const card = document.createElement("article");
    card.className = "ls-card";
    card.innerHTML = `
      <div class="ls-video-wrap" title="Hover to preview · Click sound to toggle audio">
        <video src="${window.AiCUTApi ? window.AiCUTApi.resolveUrl(sc.video_url) : sc.video_url}" poster="${window.AiCUTApi ? window.AiCUTApi.resolveUrl(sc.thumbnail_url) : sc.thumbnail_url}" muted loop playsinline preload="none"></video>
        <span class="ls-badge-tl">${sc.badge || sc.aspect_ratio}</span>
        <button type="button" class="ls-sound-btn">▶ Play</button>
      </div>
      <div class="ls-card-body">
        <h3>${sc.title}</h3>
        <p>${sc.description || ""}</p>
        <div class="ls-card-foot">
          <span class="ls-meta">${dna.avg_shot_duration || "1.4"}s/cut · ${(sc.transition || "cut").replace(/_/g, " ")}</span>
          <a href="/studio?clone=${encodeURIComponent(sc.id)}" class="ls-clone-link">Clone Style →</a>
        </div>
      </div>
    `;
    const wrap = card.querySelector(".ls-video-wrap");
    const vid = card.querySelector("video");
    const snd = card.querySelector(".ls-sound-btn");
    wrap?.addEventListener("mouseenter", () => { vid?.play().catch(() => {}); });
    wrap?.addEventListener("mouseleave", () => {
      if (vid && vid.muted) { vid.pause(); vid.currentTime = 0; }
    });
    const togglePlaySound = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!vid) return;
      if (vid.paused) {
        vid.muted = false;
        vid.play().catch(() => {});
        if (snd) snd.textContent = "🔊 Playing";
      } else if (vid.muted) {
        vid.muted = false;
        if (snd) snd.textContent = "🔊 Sound On";
      } else {
        vid.pause();
        vid.muted = true;
        if (snd) snd.textContent = "▶ Play";
      }
    };
    snd?.addEventListener("click", togglePlaySound);
    wrap?.addEventListener("click", togglePlaySound);
    grid.appendChild(card);
  });
}

async function setupLandingShowcase() {
  const grid = document.getElementById("landingShowcaseGrid");
  if (grid) {
    grid.innerHTML = Array.from({ length: 4 }, () => `<div class="ls-skeleton" aria-hidden="true"></div>`).join("");
  }
  document.querySelectorAll("#landingShowcaseFilters .ls-ftab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#landingShowcaseFilters .ls-ftab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      landingFilter = btn.dataset.lsf || "all";
      renderLandingShowcases();
    });
  });
  try {
    const res = await (window.AiCUTApi ? window.AiCUTApi.apiFetch : fetch)("/api/showcases");
    if (!res.ok) return;
    const data = await res.json();
    landingShowcases = data.showcases || [];
    renderLandingShowcases();
  } catch {
    // Fallback cleanly without leaving skeletons stuck
  }
}

function showLandingToast(msg, isError = false) {
  const stack = document.getElementById("landingToastContainer");
  if (!stack) return;
  const node = document.createElement("div");
  node.className = `toast-item${isError ? " error" : ""}`;
  node.textContent = msg;
  stack.appendChild(node);
  setTimeout(() => node.remove(), 4200);
}

let heroAspect = "9:16";

function setupHeroDropzone() {
  const drop = document.getElementById("heroDropzone");
  const inp = document.getElementById("heroFileInput");
  const cta = document.getElementById("heroStartCta");

  document.querySelectorAll("#heroAspectPills .ha-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll("#heroAspectPills .ha-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      heroAspect = pill.dataset.aspect || "9:16";
      if (cta) cta.href = `/studio?aspect=${encodeURIComponent(heroAspect)}`;
      HERO_MODES.high_retention.aspect = heroAspect;
      if (landingVariantsById[activeMode] && heroLiveEngine) {
        applyLiveCustomizerPatch(landingVariantsById[activeMode], { aspect_ratio: heroAspect });
        syncLandingCustomizerControls(landingVariantsById[activeMode]);
        heroLiveEngine.refreshStylesOnly(landingVariantsById[activeMode]);
      }
      showLandingToast(`Aspect preset set to ${heroAspect}`);
    });
  });

  if (!drop || !inp) return;

  const uploadAndLaunch = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
    if (!files.length) return;
    const me = window.AiCUTApi ? await window.AiCUTApi.getCurrentUser() : null;
    if (!me || !me.id) {
      showLandingToast("Sign in to upload clips & launch AiCUT Studio.");
      location.href = `/login?next=${encodeURIComponent(`/studio?aspect=${encodeURIComponent(heroAspect)}`)}`;
      return;
    }

    drop.classList.add("uploading");
    const titleEl = document.getElementById("heroDropTitle");
    const subEl = document.getElementById("heroDropSub");
    if (titleEl) titleEl.textContent = `Uploading ${files.length} clip(s) & priming 540p Studio proxy...`;
    if (subEl) subEl.textContent = `Target preset ${heroAspect} · Initializing workspace`;

    try {
      const data = window.AiCUTApi
        ? await window.AiCUTApi.uploadFilesViaPresignedUrls({
            files,
            aspectRatio: heroAspect,
            styleKey: "auto",
            onProgress: (msg, pct) => {
              if (titleEl) titleEl.textContent = msg;
              if (subEl) subEl.textContent = `Target preset ${heroAspect} · ${pct}%`;
            },
          })
        : await (async () => {
            const fd = new FormData();
            files.forEach((f) => fd.append("raw_clips", f));
            fd.append("aspect_ratio", heroAspect);
            fd.append("style_key", "auto");
            const res = await fetch("/api/projects/import", { method: "POST", body: fd });
            const json = await res.json();
            if (!res.ok) throw new Error(json.detail || "Upload failed");
            return json;
          })();
      showLandingToast("Project initialized — opening Studio...");
      location.href = data.redirect_url || `/studio?project=${encodeURIComponent(data.job_id)}`;
    } catch (err) {
      drop.classList.remove("uploading");
      if (titleEl) titleEl.textContent = "Drop raw clips here to launch straight into Studio";
      if (subEl) subEl.textContent = "Instant 540p H.264 scrubbing proxy · SHA-256 audio peaks";
      showLandingToast(err.message || "Could not import video", true);
    }
  };

  drop.addEventListener("click", () => inp.click());
  drop.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inp.click(); }
  });
  inp.addEventListener("change", () => {
    if (inp.files?.length) uploadAndLaunch(inp.files);
    inp.value = "";
  });
  drop.addEventListener("dragover", (e) => {
    e.preventDefault();
    drop.classList.add("drag-over");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("drag-over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("drag-over");
    if (e.dataTransfer?.files?.length) uploadAndLaunch(e.dataTransfer.files);
  });
}

function setupCommandPalette() {
  const modal = document.getElementById("cmdPalette");
  const input = document.getElementById("cmdSearchInput");
  const list = document.getElementById("cmdResults");
  let sel = 0;

  const render = (q = "") => {
    const filtered = COMMANDS.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()));
    sel = Math.min(sel, Math.max(0, filtered.length - 1));
    list.innerHTML = "";
    filtered.forEach((cmd, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `cmd-item${idx === sel ? " selected" : ""}`;
      btn.innerHTML = `<span>${cmd.label}</span><span class="sub">${cmd.sub}</span>`;
      btn.addEventListener("click", () => {
        close();
        cmd.action();
      });
      list.appendChild(btn);
    });
    return filtered;
  };

  const open = () => {
    modal.classList.remove("hidden");
    input.value = "";
    sel = 0;
    render();
    input.focus();
  };
  const close = () => modal.classList.add("hidden");

  document.getElementById("openCmdPaletteBtn")?.addEventListener("click", open);
  document.getElementById("closerCmdBtn")?.addEventListener("click", open);
  document.getElementById("cmdBackdrop")?.addEventListener("click", close);
  input?.addEventListener("input", () => {
    sel = 0;
    render(input.value);
  });

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      modal.classList.contains("hidden") ? open() : close();
    } else if (!modal.classList.contains("hidden")) {
      const filtered = COMMANDS.filter((c) => c.label.toLowerCase().includes(input.value.toLowerCase()));
      if (e.key === "Escape") close();
      else if (e.key === "ArrowDown") {
        e.preventDefault();
        sel = Math.min(filtered.length - 1, sel + 1);
        render(input.value);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        sel = Math.max(0, sel - 1);
        render(input.value);
      } else if (e.key === "Enter" && filtered[sel]) {
        e.preventDefault();
        close();
        filtered[sel].action();
      }
    }
  });
}

async function syncLandingAuthHeader() {
  if (!window.AiCUTApi) return;
  await window.AiCUTApi.loadConfig(false);
  const user = await window.AiCUTApi.getCurrentUser();
  const signInLink = document.getElementById("navSignInLink");
  const projectsLink = document.getElementById("navProjectsLink");
  const userChip = document.getElementById("navUserChip");
  if (user && user.id) {
    signInLink?.classList.add("hidden");
    projectsLink?.classList.remove("hidden");
    if (userChip) {
      userChip.textContent = `${user.email} · ${String(user.plan_tier || "free").toUpperCase()}`;
      userChip.classList.remove("hidden");
    }
  } else {
    signInLink?.classList.remove("hidden");
    projectsLink?.classList.add("hidden");
    userChip?.classList.add("hidden");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  syncLandingAuthHeader();
  document.querySelectorAll("#heroModeTabs .w-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll("#heroModeTabs .w-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      applyHeroMode(tab.dataset.mode);
    });
  });

  applyHeroMode("high_retention");
  startStarfield();
  startStudioSimulation();
  setupLandingLiveDemo();
  setupInteractiveDepth();
  setupWorkflowSteps();
  startScrollChoreography();
  setupReveals();
  setupPricingToggle();
  setupCommandPalette();
  setupLandingShowcase();
  setupHeroDropzone();
});
