const TOAST_HOST_ID = "studioToastContainer";

export function showToast(message, variant = "info", durationMs = 3800) {
  const host = document.getElementById(TOAST_HOST_ID);
  if (!host || !message) return;

  const toast = document.createElement("div");
  toast.className = `studio-toast ${variant}`;
  const icon = variant === "error" ? "⚠" : variant === "success" ? "✓" : "●";
  toast.innerHTML = `<span class="st-ico">${icon}</span><span class="st-msg"></span>`;
  toast.querySelector(".st-msg").textContent = String(message);
  host.appendChild(toast);

  requestAnimationFrame(() => toast.classList.add("show"));
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 220);
  }, durationMs);
}

window.AiCUTToast = showToast;
