function drawSegmentWaveform(canvas, peaks, clipDuration, segStart, segEnd, muted) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (muted) {
    ctx.strokeStyle = "rgba(255, 107, 107, 0.45)";
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
    return;
  }

  const list = Array.isArray(peaks) && peaks.length ? peaks : [0.22, 0.55, 0.35, 0.68, 0.4, 0.6, 0.3, 0.5];
  const dur = Math.max(0.5, Number(clipDuration || segEnd || 10));
  const f0 = Math.max(0, Math.min(1, segStart / dur));
  const f1 = Math.max(f0 + 0.02, Math.min(1, segEnd / dur));
  const i0 = Math.floor(f0 * (list.length - 1));
  const i1 = Math.max(i0 + 1, Math.ceil(f1 * (list.length - 1)));
  const slice = list.slice(i0, i1 + 1);

  const barCount = Math.max(10, Math.floor(w / 4));
  ctx.fillStyle = "rgba(124, 108, 255, 0.85)";
  for (let b = 0; b < barCount; b++) {
    const pIdx = Math.min(slice.length - 1, Math.floor((b / barCount) * slice.length));
    const amp = Math.max(0.08, Number(slice[pIdx] ?? 0.25));
    const bh = Math.max(2, amp * (h - 4));
    ctx.fillRect(b * 4, (h - bh) / 2, 2.2, bh);
  }
}

export function renderMultiTrackTimeline({
  container,
  cuts,
  activeWindows,
  clipsMeta = [],
  zoomLevel = 1,
  playheadSec = 0,
  totalDuration = 0,
  selectedSegIdx = -1,
  diffSummary = null,
  onSeek,
  onSelectSeg,
}) {
  if (!container) return;

  const trackV1 = container.querySelector("#trackV1Lane");
  const trackA1 = container.querySelector("#trackA1Lane");
  const trackT1 = container.querySelector("#trackT1Lane");
  const trackK1 = container.querySelector("#trackK1Lane");
  const rulerEl = container.querySelector("#timelineRuler");
  const innerEl = container.querySelector("#mtInner");
  if (!trackV1 || !trackA1 || !trackT1 || !trackK1 || !innerEl) return;

  const widthPct = Math.max(100, Math.min(400, Math.round(zoomLevel * 100)));
  innerEl.style.width = `${widthPct}%`;

  const enabledWins = activeWindows.filter((w) => w.enabled !== false);
  const maxDur = Math.max(0.5, totalDuration || (enabledWins.length ? enabledWins[enabledWins.length - 1].endAt : 1));

  if (rulerEl) {
    rulerEl.innerHTML = "";
    const step = maxDur > 60 ? 10 : maxDur > 24 ? 5 : 2;
    for (let t = 0; t <= maxDur; t += step) {
      const tick = document.createElement("span");
      tick.className = "mt-ruler-tick";
      tick.style.left = `${(t / maxDur) * 100}%`;
      tick.textContent = `${t}s`;
      rulerEl.appendChild(tick);
    }
  }

  trackV1.innerHTML = "";
  trackA1.innerHTML = "";
  trackT1.innerHTML = "";
  trackK1.innerHTML = "";

  const clipMap = new Map();
  (clipsMeta || []).forEach((c) => clipMap.set(Number(c.clip_index), c));

  const diffRemovedSet = new Set();
  const diffChangedSet = new Set();
  if (diffSummary && Array.isArray(diffSummary.changes)) {
    diffSummary.changes.forEach((ch) => {
      if (!ch.segment_id) return;
      if (ch.kind === "removed_or_trimmed") diffRemovedSet.add(ch.segment_id);
      else diffChangedSet.add(ch.segment_id);
    });
  }

  activeWindows.forEach((win) => {
    const idx = win.index;
    const c = cuts[idx];
    if (!c || win.enabled === false) return;

    const segDur = Math.max(0.25, win.endAt - win.startAt);
    const flexVal = String(segDur);
    const isPlaying = playheadSec >= win.startAt && playheadSec < win.endAt;
    const isSelected = idx === selectedSegIdx;
    const segId = c.id || `seg_${idx}`;

    // V1 Video Segment
    const vSeg = document.createElement("div");
    vSeg.className = `mt-block v1${isPlaying ? " active" : ""}${isSelected ? " selected" : ""}${diffChangedSet.has(segId) ? " diff-mod" : ""}${diffRemovedSet.has(segId) ? " diff-del" : ""}`;
    vSeg.style.flex = flexVal;
    vSeg.dataset.segIdx = String(idx);
    vSeg.title = `#${idx + 1} ${c.source_clip || ""} (${win.startAt.toFixed(1)}s–${win.endAt.toFixed(1)}s)`;
    const spdTag = Number(c.speed_factor || 1) > 1.02 ? ` · ${Number(c.speed_factor).toFixed(2)}x` : "";
    vSeg.innerHTML = `<span class="mt-b-title">#${idx + 1}${spdTag}</span><span class="mt-b-sub">${segDur.toFixed(1)}s</span>`;
    vSeg.addEventListener("click", (e) => {
      e.stopPropagation();
      onSelectSeg?.(idx);
      onSeek?.(win.startAt);
    });
    trackV1.appendChild(vSeg);

    // A1 Waveform & J/L Overlap Block
    const aSeg = document.createElement("div");
    aSeg.className = `mt-block a1${c.muted ? " muted" : ""}`;
    aSeg.style.flex = flexVal;
    const jlLead = Number(c.audio_lead_in_sec || 0);
    const jlTrail = Number(c.audio_trail_out_sec || 0);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(48, Math.min(220, Math.round(segDur * 32)));
    canvas.height = 24;
    canvas.className = "mt-wave-canvas";
    aSeg.appendChild(canvas);
    if (jlLead > 0.04 || jlTrail > 0.04) {
      const badge = document.createElement("span");
      badge.className = "mt-jl-tag";
      badge.textContent = `${jlLead > 0.04 ? "J " : ""}${jlTrail > 0.04 ? "L" : ""}`.trim();
      aSeg.appendChild(badge);
    }
    const cInfo = clipMap.get(Number(c.clip_index || 0));
    drawSegmentWaveform(canvas, cInfo?.peaks, cInfo?.duration || 0, Number(c.source_start || 0), Number(c.source_end || 1), Boolean(c.muted));
    trackA1.appendChild(aSeg);

    // T1 Caption Segment
    const tSeg = document.createElement("div");
    const txt = String(c.text || "").trim();
    tSeg.className = `mt-block t1${txt ? "" : " empty"}`;
    tSeg.style.flex = flexVal;
    tSeg.textContent = txt ? txt.slice(0, 28) : "B-Roll";
    trackT1.appendChild(tSeg);

    // K1 Keyframe Track
    const kSeg = document.createElement("div");
    kSeg.className = "mt-block k1";
    kSeg.style.flex = flexVal;
    const zoomF = Number(c.zoom_factor || 1);
    if (zoomF > 1.02) {
      kSeg.innerHTML = `<span class="kf-diamond" title="Spring Zoom ${zoomF.toFixed(2)}x">◆ ${zoomF.toFixed(2)}x</span>`;
    } else if (c.motion_pan) {
      kSeg.innerHTML = `<span class="kf-diamond pan" title="Ease Pan Motion">◇ Pan</span>`;
    }
    trackK1.appendChild(kSeg);
  });
}

export function snapPlayheadToEdges(rawSec, activeWindows, thresholdSec = 0.25) {
  let best = rawSec;
  let bestDist = thresholdSec;
  let snappedEdge = null;
  for (const w of activeWindows) {
    if (w.enabled === false) continue;
    for (const edge of [w.startAt, w.endAt]) {
      const d = Math.abs(rawSec - edge);
      if (d <= bestDist) {
        bestDist = d;
        best = edge;
        snappedEdge = edge;
      }
    }
  }
  return { time: Math.max(0, best), snappedEdge };
}
