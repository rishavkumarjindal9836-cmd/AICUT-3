(function () {
  "use strict";

  const navUserEmail = document.getElementById("navUserEmail");
  const signOutBtn = document.getElementById("signOutBtn");
  const quotaEmail = document.getElementById("quotaEmail");
  const quotaTier = document.getElementById("quotaTier");
  const quotaLimits = document.getElementById("quotaLimits");
  const quotaRetention = document.getElementById("quotaRetention");
  const projectsGrid = document.getElementById("projectsGrid");
  const quickUploadDropzone = document.getElementById("quickUploadDropzone");
  const quickUploadInput = document.getElementById("quickUploadInput");
  const quickUploadBtn = document.getElementById("quickUploadBtn");
  const quickUploadStatus = document.getElementById("quickUploadStatus");

  function fmtExpiry(iso) {
    if (!iso) return "Active";
    const diffMs = new Date(iso).getTime() - Date.now();
    if (Number.isNaN(diffMs)) return "Active";
    if (diffMs <= 0) return "Scheduled for cleanup";
    const hours = Math.floor(diffMs / 3600000);
    const mins = Math.floor((diffMs % 3600000) / 60000);
    return `Expires in ${hours}h ${mins}m`;
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));
  }

  async function loadDashboard() {
    const cfg = await window.AiCUTApi.loadConfig(true);
    const user = await window.AiCUTApi.getCurrentUser();
    if (!user || !user.id) {
      window.location.href = "/login?next=" + encodeURIComponent("/projects");
      return;
    }

    const tierKey = String(user.plan_tier || "free").toLowerCase();
    const tierInfo = (cfg && cfg.tiers && cfg.tiers[tierKey]) || {};
    const maxMb = tierInfo.max_file_bytes
      ? Math.round(Number(tierInfo.max_file_bytes) / (1024 * 1024))
      : tierInfo.max_file_mb || 200;
    const maxSec = tierInfo.max_duration_sec || 180;
    const retentionHrs = user.retention_hours || tierInfo.retention_hours || 24;

    navUserEmail.textContent = user.email;
    quotaEmail.textContent = user.full_name ? `${user.full_name} (${user.email})` : user.email;
    quotaTier.textContent = tierKey.toUpperCase();
    quotaLimits.textContent = `${maxMb} MB max · ${Math.round(maxSec / 60)} min max`;
    quotaRetention.textContent = `Auto-cleanup after ${retentionHrs}h`;

    await refreshProjects();
  }

  async function refreshProjects() {
    projectsGrid.innerHTML = '<div class="empty-state">Loading your projects...</div>';
    try {
      const data = await window.AiCUTApi.apiJson("/api/jobs", { method: "GET" });
      const jobs = Array.isArray(data.jobs) ? data.jobs : [];
      if (!jobs.length) {
        projectsGrid.innerHTML = `
          <div class="empty-state">
            <h3 style="margin:0 0 8px;color:var(--text);">No projects yet</h3>
            <p style="margin:0 0 16px;font-size:14px;">Drop a video above or open AiCUT Studio to generate 4 live AI edit presets and export 1080p MP4.</p>
            <a href="/studio" class="btn-studio-primary">Open AiCUT Studio</a>
          </div>
        `;
        return;
      }

      projectsGrid.innerHTML = jobs
        .map((job) => {
          const jid = encodeURIComponent(job.job_id);
          const status = String(job.status || "ready").toLowerCase();
          const thumbHtml = job.thumbnail_url
            ? `<img src="${escapeHtml(window.AiCUTApi.resolveUrl(job.thumbnail_url))}" alt="${escapeHtml(job.title)}" loading="lazy" />`
            : `<span style="font-size:12px;color:var(--muted);letter-spacing:0.06em;text-transform:uppercase;">${escapeHtml(job.aspect_ratio || "9:16")} Draft</span>`;
          const dlBtn = job.download_url
            ? `<a class="btn-studio-ghost" href="${escapeHtml(window.AiCUTApi.resolveUrl(job.download_url))}" download>MP4</a>`
            : "";

          return `
            <article class="proj-card" data-job-id="${escapeHtml(job.job_id)}">
              <div class="proj-thumb">
                ${thumbHtml}
                <span class="proj-status ${escapeHtml(status)}">${escapeHtml(status)}</span>
              </div>
              <div class="proj-body">
                <h3 class="proj-title">${escapeHtml(job.title || "Untitled Project")}</h3>
                <div class="proj-meta">
                  <span>${escapeHtml(job.style_key || "auto")}</span>
                  <span>·</span>
                  <span>${escapeHtml(job.aspect_ratio || "9:16")}</span>
                  <span>·</span>
                  <span>${escapeHtml(fmtExpiry(job.expires_at))}</span>
                </div>
                <div class="proj-card-actions">
                  <a class="btn-studio-primary" style="flex:1;justify-content:center;" href="/studio?project=${jid}">Open Studio</a>
                  ${dlBtn}
                  <button type="button" class="btn-studio-ghost btn-del-proj" data-id="${escapeHtml(job.job_id)}">Delete</button>
                </div>
              </div>
            </article>
          `;
        })
        .join("");

      projectsGrid.querySelectorAll(".btn-del-proj").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const targetId = btn.getAttribute("data-id");
          if (!targetId) return;
          btn.disabled = true;
          btn.textContent = "Deleting...";
          try {
            await window.AiCUTApi.apiJson(`/api/jobs/${encodeURIComponent(targetId)}`, { method: "DELETE" });
            await refreshProjects();
          } catch (err) {
            alert(err.message || "Could not delete project.");
            btn.disabled = false;
            btn.textContent = "Delete";
          }
        });
      });
    } catch (err) {
      if (err.status === 401) {
        window.location.href = "/login?next=" + encodeURIComponent("/projects");
        return;
      }
      projectsGrid.innerHTML = `<div class="empty-state">Error loading projects: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function handleQuickFiles(files) {
    if (!files || !files.length) return;
    quickUploadBtn.disabled = true;
    try {
      const res = await window.AiCUTApi.uploadFilesViaPresignedUrls({
        files,
        styleKey: "auto",
        aspectRatio: "9:16",
        onProgress: (msg, pct) => {
          quickUploadStatus.textContent = `${msg} (${pct}%)`;
        },
      });
      window.location.href = res.redirect_url || `/studio?project=${encodeURIComponent(res.job_id)}`;
    } catch (err) {
      quickUploadStatus.textContent = `Upload error: ${err.message}`;
      quickUploadBtn.disabled = false;
    }
  }

  quickUploadBtn.addEventListener("click", () => quickUploadInput.click());
  quickUploadInput.addEventListener("change", (e) => handleQuickFiles(e.target.files));
  quickUploadDropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    quickUploadDropzone.classList.add("is-dragover");
  });
  quickUploadDropzone.addEventListener("dragleave", () => {
    quickUploadDropzone.classList.remove("is-dragover");
  });
  quickUploadDropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    quickUploadDropzone.classList.remove("is-dragover");
    handleQuickFiles(e.dataTransfer && e.dataTransfer.files);
  });

  signOutBtn.addEventListener("click", async () => {
    await window.AiCUTApi.logout();
    window.location.href = "/login";
  });

  loadDashboard();
})();
