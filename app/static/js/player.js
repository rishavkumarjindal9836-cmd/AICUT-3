export class StudioPlayerController {
  constructor(videoEl, { shuttleBadgeEl, onTimeSync } = {}) {
    this.videoEl = videoEl;
    this.shuttleBadgeEl = shuttleBadgeEl;
    this.onTimeSync = onTimeSync;
    this.shuttleRate = 0;
    this.revTimer = null;
  }

  stopShuttle(resetRate = true) {
    if (this.revTimer) {
      clearInterval(this.revTimer);
      this.revTimer = null;
    }
    this.shuttleRate = 0;
    if (resetRate && this.videoEl) {
      this.videoEl.playbackRate = window.__aicut?.state?.playbackSpeed || 1;
    }
    this._updateBadge("");
  }

  _updateBadge(txt) {
    if (!this.shuttleBadgeEl) return;
    if (!txt) {
      this.shuttleBadgeEl.classList.add("hidden");
      this.shuttleBadgeEl.textContent = "";
    } else {
      this.shuttleBadgeEl.textContent = txt;
      this.shuttleBadgeEl.classList.remove("hidden");
    }
  }

  togglePlayPause() {
    if (!this.videoEl) return;
    this.stopShuttle();
    if (this.videoEl.paused) {
      this.videoEl.play().catch(() => {});
    } else {
      this.videoEl.pause();
    }
  }

  pauseStop() {
    if (!this.videoEl) return;
    this.stopShuttle();
    this.videoEl.pause();
    this._updateBadge("⏸ PAUSED");
    setTimeout(() => this._updateBadge(""), 900);
  }

  shuttleBackward() {
    if (!this.videoEl) return;
    if (this.revTimer) {
      clearInterval(this.revTimer);
      this.revTimer = null;
    }
    this.videoEl.pause();
    this.shuttleRate = this.shuttleRate === -1 ? -2 : this.shuttleRate === -2 ? -4 : -1;
    const step = Math.abs(this.shuttleRate) * 0.08;
    this._updateBadge(`◀◀ ${this.shuttleRate}x`);
    this.revTimer = setInterval(() => {
      if (!this.videoEl) return;
      const next = Math.max(0, (this.videoEl.currentTime || 0) - step);
      this.videoEl.currentTime = next;
      this.onTimeSync?.(next);
      if (next <= 0.02) this.stopShuttle();
    }, 80);
  }

  shuttleForward() {
    if (!this.videoEl) return;
    if (this.revTimer) {
      clearInterval(this.revTimer);
      this.revTimer = null;
    }
    this.shuttleRate = this.shuttleRate === 1 ? 2 : this.shuttleRate === 2 ? 4 : 1;
    this.videoEl.playbackRate = Math.min(4, Math.max(1, this.shuttleRate));
    this.videoEl.play().catch(() => {});
    this._updateBadge(`${this.shuttleRate}x ▶▶`);
  }
}
