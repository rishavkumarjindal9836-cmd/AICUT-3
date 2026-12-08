# AiCUT Studio — Automated AI Video Editing & Cloud Rendering SaaS

AiCUT is a full-stack AI video editing studio featuring instant 4-preset live browser previews (`@540p` H.264 scrubbing proxy), multi-user JWT + Google OAuth workspaces, presigned S3/R2 direct uploads, `faster-whisper` transcription, `pedalboard` audio mastering, `FFmpeg` / NVENC cloud exports, and automated retention cleanup.

---

## Project Architecture

```text
AiCUT/
├── app/
│   ├── main.py                  # FastAPI server, render jobs, proxy/video streaming
│   ├── routes_auth_storage.py   # Auth, Google OAuth, presigned S3/local upload endpoints
│   ├── project_store.py         # User-scoped project & media asset DB helpers
│   └── static/                  # Landing page (/), Studio (/studio), Auth (/login), Projects (/projects)
├── engine/
│   ├── config.py                # Env settings, CORS allowlist, tier quotas, DB URL helper
│   ├── database.py              # SQLAlchemy ORM (Users, AuthSessions, Projects, MediaAssets)
│   ├── auth.py                  # Password hashing (scrypt), JWT & scoped media tokens, OAuth
│   ├── storage.py               # Local disk & S3/R2 presigned URL adapter + upload validation
│   ├── variants.py              # Multi-variant ProjectEDL generator + demo bundle
│   ├── director.py              # Timeline planning, AI EDL diffs, cut editing
│   ├── encoder.py               # Auto-detect h264_nvenc vs multi-threaded libx264
│   ├── audio_master.py          # pedalboard voice mastering + auto-ducking
│   ├── renderer.py              # FFmpeg final 1080p MP4 render + SRT + FCPXML export
│   ├── cleanup.py               # 24h–72h expired media & FFmpeg temp chunk reaper
│   └── ...
├── assets/                      # Fonts, royalty-free audio beds, SFX, vignette overlays
├── backend/
│   ├── Dockerfile               # Production container image (Python 3.11 + FFmpeg + uvicorn)
│   └── tests/test_pipeline.py   # Backend API, auth isolation, E2E render & speed benchmark tests
├── e2e/studio.spec.ts           # Playwright browser verification suite
├── scripts/build_static_config.js # Injects VITE_API_BASE_URL for Vercel static hosting
├── vercel.json                  # Vercel static routing + cache headers
├── requirements.txt             # Python dependencies
└── .env.example                 # Environment configuration template
```

---

## 1. Local Development Setup

```bash
# Install Python dependencies (requires FFmpeg & ffprobe in PATH)
pip install -r requirements.txt

# Copy env template and start server
cp .env.example .env
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000` in your browser (or double-click `start_aicut.bat` on Windows).

---

## 2. Clean GitHub Upload & Cloud Hosting Guide

### Before Uploading to GitHub
Never commit `data/`, `node_modules/`, `.env`, `debug.log`, `.pytest_cache/`, or `test-results/`. They are already excluded in `.gitignore`, keeping the repository around **~35 MB**.

### Option A: Single-Service Cloud Host (Railway / Render / Fly.io / VPS)
Deploy the root directory using [`backend/Dockerfile`](backend/Dockerfile):
- Build command / Dockerfile path: `backend/Dockerfile` (Docker build context `.`)
- Healthcheck endpoint: `/api/health`
- Set environment variables:
  - `APP_ENV=prod`
  - `JWT_SECRET_KEY=<strong-random-32+-char-secret>`
  - `DATABASE_URL=postgresql://...` (or SQLite on a mounted persistent disk at `/app/data`)
  - `FRONTEND_ORIGIN=https://your-domain.com`
  - `CORS_ORIGINS=https://your-domain.com`
  - Optional: `STORAGE_BACKEND=s3`, `S3_ENDPOINT_URL`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`

### Option B: Split Hosting (Vercel Frontend + Docker Backend)
1. **Deploy Backend** (Render / Railway / Fly.io / Cloud Run) using `backend/Dockerfile`.
2. **Deploy Frontend to Vercel** connecting the GitHub repository (`vercel.json` is preconfigured):
   - Set Vercel Environment Variable: `VITE_API_BASE_URL=https://your-backend-domain.com`
   - Vercel automatically runs `node scripts/build_static_config.js` during build to wire the frontend to your backend API.
3. **Update Backend Environment Variables** to allow your Vercel domain:
   - `APP_ENV=prod`
   - `FRONTEND_ORIGIN=https://your-site.vercel.app`
   - `CORS_ORIGINS=https://your-site.vercel.app`
   - `COOKIE_SAMESITE=none`
   - `GOOGLE_REDIRECT_URI=https://your-backend-domain.com/api/auth/google/callback` (if using Google OAuth)
4. **Configure Cloudflare R2 / AWS S3 Bucket CORS** (required for direct browser `PUT` presigned uploads) to allow `PUT` and `GET` from `https://your-site.vercel.app`.

---

## 3. Running Verification Tests

```bash
# Backend unit, auth isolation, storage & speed benchmark tests
pytest backend/tests/test_pipeline.py -v -s

# Full browser E2E suite (optional local dev dependency)
npm install
npx playwright install chromium
npm run test:e2e
```
