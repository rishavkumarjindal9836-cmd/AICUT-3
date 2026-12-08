from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import shutil
import sys
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import quote

BASE_DIR = Path(__file__).resolve().parent.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.project_store import (
    create_project_record,
    ensure_local_raw_clips,
    register_media_asset,
    require_user_project,
    serialize_project_summary,
    sync_export_artifacts_to_storage_and_db,
    sync_meta_snapshot_to_db,
    sync_prepared_media_to_db_and_storage,
    sync_variants_to_db,
)
from app.routes_auth_storage import router as auth_storage_router
from engine.auth import get_current_user, get_media_user, get_optional_user, serialize_user
from engine.cleanup import CleanupScheduler, purge_job_temp_chunks
from engine.config import get_cors_origins, get_tier_quota
from engine.database import MediaAssetRecord, ProjectRecord, User, db_session, get_db, init_db
from engine.storage import get_storage_adapter, validate_upload_precheck, validate_video_duration_and_stream

from engine import (
    ASPECT_DIMENSIONS,
    CACHE_ROOT,
    CAPTION_THEMES,
    CAPTION_WORD_PACES,
    COLOR_PRESETS,
    EDITING_STYLES,
    FONT_FAMILY_MAP,
    FRAMING_MODES,
    SHOWCASE_DIR,
    TRANSITION_TYPES,
    ClipConfig,
    EditPlan,
    JobCancelledError,
    ProjectEDL,
    StudioJobQueue,
    StudioOptions,
    analyze_reference_video,
    build_edit_plan,
    cache_remote_track,
    edit_plan_to_project_edl,
    ensure_demo_variants_bundle,
    ensure_showcase_library,
    generate_ai_style_variants,
    get_active_video_encoder,
    get_music_library,
    prepare_media_asset,
    probe_video,
    project_edl_to_edit_plan,
    propose_edl_ai_diff,
    rebuild_edit_plan_from_cuts,
    render_edit_plan,
    resolve_builtin_music_path,
    search_music_api,
)
from engine.models import RawClipInfo, ReferenceStyleDNA

STATIC_DIR = Path(__file__).resolve().parent / "static"
DATA_DIR = BASE_DIR / "data"
JOBS_DIR = DATA_DIR / "jobs"
REF_CACHE_DIR = DATA_DIR / "ref_cache"
CONFIG_PATH = DATA_DIR / "config.json"

DATA_DIR.mkdir(parents=True, exist_ok=True)
JOBS_DIR.mkdir(parents=True, exist_ok=True)
REF_CACHE_DIR.mkdir(parents=True, exist_ok=True)

CLEANUP_SCHEDULER = CleanupScheduler()


def _warmup_public_media_async() -> None:
    try:
        ensure_demo_variants_bundle()
    except Exception:
        pass
    try:
        ensure_showcase_library()
    except Exception:
        pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    CLEANUP_SCHEDULER.start()
    if os.environ.get("AICUT_SKIP_WARMUP", "").strip() != "1":
        threading.Thread(target=_warmup_public_media_async, name="aicut-warmup", daemon=True).start()
    try:
        yield
    finally:
        CLEANUP_SCHEDULER.stop()


app = FastAPI(title="AiCUT Studio API", version="2.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_cors_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length", "Content-Disposition"],
)
app.include_router(auth_storage_router)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

JOB_QUEUE = StudioJobQueue(JOBS_DIR, max_workers=2)


def _safe_filename(name: str, fallback: str = "file.mp4") -> str:
    clean = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(name or fallback).name).strip("._")
    return clean or fallback


def _parse_json_safe(raw: str, default: Any) -> Any:
    if not raw or not isinstance(raw, str):
        return default
    try:
        parsed = json.loads(raw)
        return parsed if type(parsed) is type(default) else default
    except Exception:
        return default


def _parse_clip_configs(raw_items: Any) -> List[ClipConfig]:
    if not isinstance(raw_items, list):
        return []
    return [ClipConfig.from_dict(item, i) for i, item in enumerate(raw_items) if isinstance(item, dict)]


def _load_config() -> Dict[str, Any]:
    if CONFIG_PATH.exists():
        try:
            return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"gemini_api_key": ""}


def _save_config(cfg: Dict[str, Any]) -> None:
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2), encoding="utf-8")


def _get_gemini_key() -> str:
    cfg = _load_config()
    return str(cfg.get("gemini_api_key") or os.environ.get("GEMINI_API_KEY") or "").strip()


def _get_freesound_key() -> str:
    cfg = _load_config()
    return str(cfg.get("freesound_api_key") or os.environ.get("FREESOUND_API_KEY") or "").strip()


def _mask_key(key: str) -> str:
    if len(key) <= 8:
        return "*" * len(key)
    return key[:4] + "..." + key[-4:]


def _write_job_meta(job_id: str, data: Dict[str, Any]) -> None:
    JOB_QUEUE.write_meta(job_id, data)
    sync_meta_snapshot_to_db(job_id, data)


def _read_job_meta(job_id: str) -> Optional[Dict[str, Any]]:
    return JOB_QUEUE.read_meta(job_id)


def _update_job(job_id: str, **updates: Any) -> None:
    updated = JOB_QUEUE.update_job(job_id, **updates)
    sync_meta_snapshot_to_db(job_id, updated)


def _process_hook_for(job_id: str):
    def _hook(proc, active: bool) -> None:
        if proc is None:
            return
        if active:
            JOB_QUEUE.register_process(job_id, proc)
        else:
            JOB_QUEUE.unregister_process(job_id, proc)
    return _hook


def _compose_job_timings(
    *,
    meta: Dict[str, Any],
    plan: EditPlan,
    report: Dict[str, Any],
    proxy_ms: Optional[float] = None,
    transcribe_ms: Optional[float] = None,
    total_ms: float = 0.0,
) -> Dict[str, Any]:
    prev = dict(meta.get("timings") or {})
    plan_st = dict(getattr(plan, "stage_timings", {}) or {})
    rep_st = dict(report.get("stage_timings") or {})

    p_ms = round(float(proxy_ms if proxy_ms is not None else prev.get("proxy_ms", 0.0)), 2)
    t_ms = round(float(transcribe_ms if transcribe_ms is not None else plan_st.get("transcribe_ms", prev.get("transcribe_ms", 0.0))), 2)
    a_ms = round(float(rep_st.get("audio_ms", 0.0)), 2)
    r_ms = round(float(rep_st.get("render_ms", 0.0)), 2)
    stage_sum = p_ms + t_ms + a_ms + r_ms
    tot_ms = round(max(float(total_ms), stage_sum), 2)

    out_dur = float(report.get("final_duration") or getattr(plan, "estimated_output_duration", 0.0) or 0.0)
    raw_dur = float(report.get("total_raw_duration") or getattr(plan, "total_raw_duration", 0.0) or 0.0)
    tot_sec = max(0.001, tot_ms / 1000.0)
    enc = get_active_video_encoder()

    rt_factor = round(out_dur / tot_sec, 2) if out_dur > 0 else 0.0
    raw_rt_factor = round(raw_dur / tot_sec, 2) if raw_dur > 0 else 0.0
    sec_per_vid = round(tot_sec / out_dur, 2) if out_dur > 0 else 0.0
    return {
        "proxy_ms": p_ms,
        "transcribe_ms": t_ms,
        "audio_ms": a_ms,
        "render_ms": r_ms,
        "total_ms": tot_ms,
        "input_duration_sec": round(raw_dur, 2),
        "output_duration_sec": round(out_dur, 2),
        "realtime_factor": rt_factor,
        "input_realtime_factor": raw_rt_factor,
        "seconds_per_video_sec": sec_per_vid,
        "speed_label": f"{rt_factor:.2f}x realtime",
        "encoder": rep_st.get("encoder") or enc["codec"],
        "hardware_accel": rep_st.get("hardware_accel") or enc["hardware_accel"],
        "encoder_label": rep_st.get("encoder_label") or enc["label"],
    }


def _finalize_render_job(
    job_id: str,
    job_dir: Path,
    plan: EditPlan,
    report: Dict[str, Any],
    raw_summaries: List[Dict[str, Any]],
    stage_msg: str,
    *,
    proxy_ms: Optional[float] = None,
    transcribe_ms: Optional[float] = None,
    total_ms: float = 0.0,
) -> None:
    meta = _read_job_meta(job_id) or {}
    timings = _compose_job_timings(
        meta=meta,
        plan=plan,
        report=report,
        proxy_ms=proxy_ms,
        transcribe_ms=transcribe_ms,
        total_ms=total_ms,
    )
    report["timings"] = timings
    report["encoder"] = timings["encoder"]
    report["hardware_accel"] = timings["hardware_accel"]

    edl_full = edit_plan_to_project_edl(plan, clips_meta=raw_summaries)
    report["edl"] = edl_full.model_dump()
    (job_dir / "project_edl.json").write_text(edl_full.model_dump_json(indent=2), encoding="utf-8")
    (job_dir / "edit_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    ver = int(time.time())
    _update_job(
        job_id,
        status="completed",
        style_key=report.get("style_key") or plan.style_key,
        aspect_ratio=report.get("aspect_ratio") or plan.aspect_ratio,
        stage=stage_msg,
        progress=100,
        report=report,
        timings=timings,
        encoder=timings["encoder"],
        video_url=f"/api/jobs/{job_id}/video?v={ver}",
        download_url=f"/api/jobs/{job_id}/video?download=1",
        thumbnail_url=f"/api/jobs/{job_id}/thumbnail?v={ver}",
    )
    user_id = str(meta.get("user_id") or "")
    if user_id:
        sync_export_artifacts_to_storage_and_db(
            job_id=job_id,
            user_id=user_id,
            job_dir=job_dir,
            edl=edl_full,
            report=report,
        )
    purge_job_temp_chunks(job_dir)


def _run_prepare_draft_pipeline(job_id: str) -> None:
    meta = _read_job_meta(job_id)
    if not meta:
        return
    user_id = str(meta.get("user_id") or "")
    t_prep0 = time.perf_counter()
    try:
        clip_records = ensure_local_raw_clips(job_id, user_id, list(meta.get("clips", [])))
        summaries: List[Dict[str, Any]] = []
        total = max(1, len(clip_records))
        for idx, rec in enumerate(clip_records):
            if JOB_QUEUE.is_cancelled(job_id):
                raise JobCancelledError()
            _update_job(
                job_id,
                status="preparing",
                stage=f"Building 540p scrubbing proxy & audio waveforms ({idx + 1}/{total})...",
                progress=15 + int((idx / total) * 75),
            )
            prep = prepare_media_asset(rec["path"], filename=rec.get("filename") or "", clip_index=idx, user_id=user_id)
            rec["sha256"] = prep["sha256"]
            rec["proxy_path"] = prep["proxy_path"]
            rec["proxy_url"] = prep["proxy_url"]
            summaries.append(prep)

        if user_id:
            sync_prepared_media_to_db_and_storage(job_id=job_id, user_id=user_id, summaries=summaries)

        proxy_ms = round((time.perf_counter() - t_prep0) * 1000.0, 2)
        prev_timings = dict(meta.get("timings") or {})
        prev_timings["proxy_ms"] = proxy_ms
        _update_job(
            job_id,
            status="draft_ready",
            stage="540p proxy, waveform peaks & scene cuts ready!",
            progress=100,
            clips=clip_records,
            raw_clips=summaries,
            timings=prev_timings,
        )
    except JobCancelledError:
        _update_job(job_id, status="cancelled", stage="Media preparation cancelled.")
        purge_job_temp_chunks(JOBS_DIR / job_id)
    except Exception as exc:
        _update_job(job_id, status="failed", stage="Media preparation failed", error=str(exc))
        purge_job_temp_chunks(JOBS_DIR / job_id)


def _run_edit_pipeline(job_id: str) -> None:
    meta = _read_job_meta(job_id)
    if not meta:
        return

    user_id = str(meta.get("user_id") or "")
    job_dir = JOBS_DIR / job_id
    work_dir = job_dir / "work"
    work_dir.mkdir(parents=True, exist_ok=True)
    gemini_key = _get_gemini_key()
    t_job0 = time.perf_counter()
    prev_proxy_ms = float((meta.get("timings") or {}).get("proxy_ms") or 0.0)

    try:
        if JOB_QUEUE.is_cancelled(job_id):
            raise JobCancelledError()

        _update_job(job_id, status="processing", stage="Probing clips, SHA-256 cache & 540p proxies...", progress=10)
        t_proxy0 = time.perf_counter()
        clip_records = ensure_local_raw_clips(job_id, user_id, list(meta.get("clips", [])))
        raw_clips: List[RawClipInfo] = []
        raw_summaries: List[Dict[str, Any]] = []
        for idx, rec in enumerate(clip_records):
            if JOB_QUEUE.is_cancelled(job_id):
                raise JobCancelledError()
            prep = prepare_media_asset(rec["path"], filename=rec.get("filename") or "", clip_index=idx, user_id=user_id)
            rec["sha256"] = prep["sha256"]
            rec["proxy_path"] = prep["proxy_path"]
            rec["proxy_url"] = prep["proxy_url"]
            probed = probe_video(rec["path"], clip_id=f"clip_{idx}")
            probed.filename = rec.get("filename") or probed.filename
            probed.sha256 = prep["sha256"]
            probed.proxy_path = prep["proxy_path"]
            raw_clips.append(probed)
            raw_summaries.append(prep)

        if not raw_clips:
            raise RuntimeError("No valid video clips were found in this job.")

        if user_id:
            sync_prepared_media_to_db_and_storage(job_id=job_id, user_id=user_id, summaries=raw_summaries)
        local_proxy_ms = (time.perf_counter() - t_proxy0) * 1000.0
        eff_proxy_ms = round(prev_proxy_ms + local_proxy_ms, 2) if (prev_proxy_ms > 0 and local_proxy_ms < 250.0) else round(local_proxy_ms, 2)

        ref_dna: Optional[ReferenceStyleDNA] = None
        ref_path = meta.get("reference_path")
        if ref_path and Path(ref_path).exists():
            _update_job(job_id, stage="Extracting Style DNA from reference video...", progress=22)
            cached_dna = meta.get("precomputed_reference_dna")
            if isinstance(cached_dna, dict) and cached_dna.get("filename"):
                ref_dna = ReferenceStyleDNA(**cached_dna)
            else:
                ref_dna = analyze_reference_video(ref_path, work_dir=str(work_dir), gemini_api_key=gemini_key)
                _update_job(job_id, reference_dna=ref_dna.to_dict())

        if JOB_QUEUE.is_cancelled(job_id):
            raise JobCancelledError()

        _update_job(
            job_id,
            stage="Running cached Whisper ASR, auto-editor & scene cut detection...",
            progress=34,
            clips=clip_records,
            raw_clips=raw_summaries,
        )

        clip_cfgs = _parse_clip_configs(meta.get("clip_configs"))
        studio_opts = StudioOptions.from_dict(meta.get("studio_options"))

        plan = build_edit_plan(
            project_id=job_id,
            title=meta.get("title") or "AiCUT Project",
            clips=raw_clips,
            style_key=meta.get("style_key") or "viral_short",
            aspect_ratio=meta.get("aspect_ratio") or "auto",
            target_duration_mode=meta.get("target_duration") or "auto",
            custom_prompt=meta.get("custom_prompt") or "",
            work_dir=str(work_dir),
            reference_dna=ref_dna,
            music_path=meta.get("music_path"),
            gemini_api_key=gemini_key,
            clip_configs=clip_cfgs,
            studio_options=studio_opts,
            user_id=user_id,
        )
        plan.music_volume = float(meta.get("music_volume", 0.18))

        _update_job(
            job_id,
            stage=f"AI Director planned {len(plan.segments)} cuts. Rendering...",
            progress=46,
            reference_dna=ref_dna.to_dict() if ref_dna else None,
        )

        def on_prog(stage_msg: str, pct: int) -> None:
            _update_job(job_id, stage=stage_msg, progress=pct)

        report = render_edit_plan(
            plan,
            job_dir=str(job_dir),
            on_progress=on_prog,
            cancel_check=lambda: JOB_QUEUE.is_cancelled(job_id),
            process_hook=_process_hook_for(job_id),
        )
        total_ms = (time.perf_counter() - t_job0) * 1000.0 + (prev_proxy_ms if prev_proxy_ms > 0 and local_proxy_ms < 250.0 else 0.0)
        _finalize_render_job(
            job_id,
            job_dir,
            plan,
            report,
            raw_summaries,
            "Edit complete and ready to watch!",
            proxy_ms=eff_proxy_ms,
            total_ms=total_ms,
        )
    except JobCancelledError:
        _update_job(job_id, status="cancelled", stage="Export cancelled.")
        purge_job_temp_chunks(job_dir)
    except Exception as exc:
        if JOB_QUEUE.is_cancelled(job_id):
            _update_job(job_id, status="cancelled", stage="Export cancelled.")
        else:
            _update_job(
                job_id,
                status="failed",
                stage="Failed during processing",
                error=str(exc),
            )
        purge_job_temp_chunks(job_dir)


def _run_apply_cuts_pipeline(job_id: str, plan: EditPlan) -> None:
    job_dir = JOBS_DIR / job_id
    t_apply0 = time.perf_counter()
    try:
        if JOB_QUEUE.is_cancelled(job_id):
            raise JobCancelledError()
        _update_job(job_id, status="processing", stage="Rendering your custom timeline cuts...", progress=52)
        (job_dir / "edit_plan.json").write_text(json.dumps(plan.to_dict(), indent=2), encoding="utf-8")

        def on_prog(stage_msg: str, pct: int) -> None:
            _update_job(job_id, stage=stage_msg, progress=pct)

        report = render_edit_plan(
            plan,
            job_dir=str(job_dir),
            on_progress=on_prog,
            cancel_check=lambda: JOB_QUEUE.is_cancelled(job_id),
            process_hook=_process_hook_for(job_id),
        )
        meta = _read_job_meta(job_id) or {}
        prev_t = dict(meta.get("timings") or {})
        prior_overhead_ms = float(prev_t.get("proxy_ms") or 0.0) + float(prev_t.get("transcribe_ms") or 0.0)
        total_ms = (time.perf_counter() - t_apply0) * 1000.0 + prior_overhead_ms
        _finalize_render_job(
            job_id,
            job_dir,
            plan,
            report,
            meta.get("raw_clips") or [],
            "Custom timeline cuts rendered!",
            total_ms=total_ms,
        )
    except JobCancelledError:
        _update_job(job_id, status="cancelled", stage="Export cancelled.")
        purge_job_temp_chunks(job_dir)
    except Exception as exc:
        if JOB_QUEUE.is_cancelled(job_id):
            _update_job(job_id, status="cancelled", stage="Export cancelled.")
        else:
            _update_job(
                job_id,
                status="failed",
                stage="Failed rendering custom cuts",
                error=str(exc),
            )
        purge_job_temp_chunks(job_dir)


@app.get("/", response_class=HTMLResponse)
async def landing() -> HTMLResponse:
    landing_path = STATIC_DIR / "landing.html"
    return HTMLResponse(landing_path.read_text(encoding="utf-8"))


@app.get("/login", response_class=HTMLResponse)
async def login_page() -> HTMLResponse:
    return HTMLResponse((STATIC_DIR / "login.html").read_text(encoding="utf-8"))


@app.get("/studio", response_class=HTMLResponse)
async def studio(request: Request, user: Optional[User] = Depends(get_optional_user)):
    if not user:
        nxt = request.url.path + (f"?{request.url.query}" if request.url.query else "")
        return RedirectResponse(url=f"/login?next={quote(nxt)}", status_code=302)
    html_path = STATIC_DIR / "index.html"
    return HTMLResponse(html_path.read_text(encoding="utf-8"))


@app.get("/projects", response_class=HTMLResponse)
async def projects_dashboard(request: Request, user: Optional[User] = Depends(get_optional_user)):
    if not user:
        return RedirectResponse(url="/login?next=/projects", status_code=302)
    return HTMLResponse((STATIC_DIR / "projects.html").read_text(encoding="utf-8"))


@app.get("/favicon.ico")
async def favicon() -> Response:
    return Response(status_code=204)


@app.get("/api/health")
async def health() -> Dict[str, Any]:
    key = _get_gemini_key()
    fs_key = _get_freesound_key()
    from engine.media_cache import resolve_auto_editor_bin

    libs = {
        "faster_whisper": bool(importlib.util.find_spec("faster_whisper")),
        "pedalboard": bool(importlib.util.find_spec("pedalboard")),
        "scenedetect": bool(importlib.util.find_spec("scenedetect")),
        "ffmpeg_python": bool(importlib.util.find_spec("ffmpeg")),
        "auto_editor": bool(resolve_auto_editor_bin()),
        "pydantic": bool(importlib.util.find_spec("pydantic")),
    }
    return {
        "status": "ok",
        "brand": "AiCUT",
        "ffmpeg_ready": shutil.which("ffmpeg") is not None,
        "ffprobe_ready": shutil.which("ffprobe") is not None,
        "encoder": get_active_video_encoder(),
        "libraries": libs,
        "gemini_configured": bool(key),
        "gemini_masked": _mask_key(key) if key else "",
        "freesound_configured": bool(fs_key),
        "freesound_masked": _mask_key(fs_key) if fs_key else "",
    }


def _validate_and_store_uploaded_clips(
    saved_clips: List[Dict[str, Any]],
    job_dir: Path,
    user: User,
    project_id: str,
) -> List[Dict[str, Any]]:
    """Validates MIME type, max file size, playable stream & duration per user plan tier, then pushes to storage."""
    quota = get_tier_quota(user.plan_tier)
    storage = get_storage_adapter()
    enriched: List[Dict[str, Any]] = []
    try:
        for idx, rec in enumerate(saved_clips):
            dest = Path(rec["path"])
            size_bytes = dest.stat().st_size if dest.exists() else 0
            norm_mime = validate_upload_precheck(
                filename=rec.get("filename") or dest.name,
                mime_type=str(rec.get("mime_type") or ""),
                file_size_bytes=size_bytes,
                quota=quota,
            )
            info = validate_video_duration_and_stream(dest, quota)
            skey = f"users/{user.id}/projects/{project_id}/raw/{idx:02d}_{_safe_filename(dest.name)}"
            storage.put_file(skey, dest, content_type=norm_mime)
            enriched.append(
                {
                    "clip_index": idx,
                    "filename": rec.get("filename") or dest.name,
                    "path": str(dest),
                    "mime_type": norm_mime,
                    "file_size_bytes": size_bytes,
                    "storage_key": skey,
                    "duration": float(info.duration),
                    "width": int(info.width),
                    "height": int(info.height),
                    "fps": float(info.fps),
                    "has_audio": bool(info.has_audio),
                }
            )
    except HTTPException:
        storage.delete_prefix(f"users/{user.id}/projects/{project_id}")
        shutil.rmtree(job_dir, ignore_errors=True)
        raise
    except Exception as exc:
        storage.delete_prefix(f"users/{user.id}/projects/{project_id}")
        shutil.rmtree(job_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail=f"Invalid media upload: {exc}")
    return enriched


@app.get("/api/styles")
async def get_styles() -> Dict[str, Any]:
    return {
        "styles": EDITING_STYLES,
        "aspects": list(ASPECT_DIMENSIONS.keys()),
        "color_presets": list(COLOR_PRESETS.keys()),
        "fonts": list(FONT_FAMILY_MAP.keys()),
        "framing_modes": list(FRAMING_MODES),
        "caption_themes": list(CAPTION_THEMES),
        "caption_word_paces": list(CAPTION_WORD_PACES),
        "transitions": list(TRANSITION_TYPES),
    }


@app.get("/api/settings")
async def get_settings(current_user: User = Depends(get_current_user)) -> Dict[str, Any]:
    key = _get_gemini_key()
    fs_key = _get_freesound_key()
    return {
        "gemini_configured": bool(key),
        "gemini_masked": _mask_key(key) if key else "",
        "freesound_configured": bool(fs_key),
        "freesound_masked": _mask_key(fs_key) if fs_key else "",
        "user": serialize_user(current_user),
    }


@app.post("/api/settings")
async def save_settings(payload: Dict[str, Any], current_user: User = Depends(get_current_user)) -> Dict[str, Any]:
    cfg = _load_config()
    if "gemini_api_key" in payload:
        cfg["gemini_api_key"] = str(payload.get("gemini_api_key") or "").strip()
    if "freesound_api_key" in payload:
        cfg["freesound_api_key"] = str(payload.get("freesound_api_key") or "").strip()
    _save_config(cfg)
    key = _get_gemini_key()
    fs_key = _get_freesound_key()
    return {
        "saved": True,
        "gemini_configured": bool(key),
        "gemini_masked": _mask_key(key) if key else "",
        "freesound_configured": bool(fs_key),
        "freesound_masked": _mask_key(fs_key) if fs_key else "",
    }


@app.get("/api/showcases")
def list_showcases() -> Dict[str, Any]:
    return {"showcases": ensure_showcase_library()}


@app.get("/api/demo/variants")
def get_demo_variants() -> Dict[str, Any]:
    """Returns cached 540p demo proxy + 4 pre-built ProjectEDL presets for Landing live preview."""
    return ensure_demo_variants_bundle()


@app.get("/api/demo/proxy")
def stream_demo_proxy(request: Request):
    """Streams the light 540p H.264 landing demo proxy with range-request scrubbing support."""
    bundle = ensure_demo_variants_bundle()
    proxy_p = Path(bundle["variants"][0]["clips"][0]["proxy_path"])
    return _stream_video_file(proxy_p, request)


@app.get("/api/showcases/{ref_id}/video")
def stream_showcase_video(ref_id: str, request: Request):
    safe_id = re.sub(r"[^A-Za-z0-9_-]", "", ref_id)
    vpath = SHOWCASE_DIR / f"{safe_id}.mp4"
    return _stream_video_file(vpath, request)


@app.get("/api/showcases/{ref_id}/thumbnail")
def get_showcase_thumbnail(ref_id: str) -> FileResponse:
    safe_id = re.sub(r"[^A-Za-z0-9_-]", "", ref_id)
    thumb = SHOWCASE_DIR / f"{safe_id}.jpg"
    if not thumb.exists():
        raise HTTPException(status_code=404, detail="Showcase thumbnail not found.")
    return FileResponse(str(thumb), media_type="image/jpeg")


@app.post("/api/showcases/{ref_id}/clone")
def clone_showcase_reference(ref_id: str) -> Dict[str, Any]:
    safe_id = re.sub(r"[^A-Za-z0-9_-]", "", ref_id)
    items = ensure_showcase_library()
    matched = next((x for x in items if x.get("id") == safe_id), None)
    src_mp4 = SHOWCASE_DIR / f"{safe_id}.mp4"
    if not matched or not src_mp4.exists():
        raise HTTPException(status_code=404, detail="Showcase style not found.")

    cache_id = uuid.uuid4().hex[:10]
    work = REF_CACHE_DIR / cache_id
    work.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_mp4, work / f"{safe_id}.mp4")
    dna_data = matched["dna"]
    (work / "dna.json").write_text(json.dumps(dna_data, indent=2), encoding="utf-8")
    return {
        "reference_cache_id": cache_id,
        "dna": dna_data,
        "showcase": matched,
    }


@app.get("/api/music/library")
def music_library_endpoint() -> Dict[str, Any]:
    return {"tracks": get_music_library()}


@app.get("/api/music/search")
def music_search_endpoint(q: str = "upbeat", source: str = "all", limit: int = 12) -> Dict[str, Any]:
    tracks = search_music_api(
        query=q,
        source=source,
        limit=max(1, min(20, limit)),
        freesound_key=_get_freesound_key(),
    )
    return {"tracks": tracks, "query": q}


@app.post("/api/music/select")
def music_select_endpoint(payload: Dict[str, Any]) -> Dict[str, Any]:
    tid = str(payload.get("id") or "").strip()
    url = str(payload.get("url") or "").strip()
    title = str(payload.get("title") or "Selected Track")
    creator = str(payload.get("creator") or "Online Audio")
    lic = str(payload.get("license") or "CC")
    genre = str(payload.get("genre") or "API Track")
    if not tid or not url:
        raise HTTPException(status_code=400, detail="Missing track id or url.")
    try:
        meta = cache_remote_track(tid, url, title=title, creator=creator, license_str=lic, genre=genre)
        return {"track": meta}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not download music track: {exc}")


@app.get("/api/music/file/{track_id}")
def stream_music_file(track_id: str) -> FileResponse:
    safe_id = re.sub(r"[^A-Za-z0-9_-]", "", track_id)
    fpath = resolve_builtin_music_path(safe_id)
    if not fpath or not fpath.exists():
        raise HTTPException(status_code=404, detail="Music file not found.")
    ext = fpath.suffix.lower()
    mtype = "audio/wav" if ext == ".wav" else "audio/mpeg"
    return FileResponse(str(fpath), media_type=mtype)


@app.post("/api/analyze-reference")
def analyze_reference_endpoint(
    reference_video: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    ref_id = uuid.uuid4().hex[:10]
    work = REF_CACHE_DIR / ref_id
    work.mkdir(parents=True, exist_ok=True)
    safe_name = _safe_filename(reference_video.filename or "reference.mp4", "reference.mp4")
    ref_path = work / safe_name

    with ref_path.open("wb") as out_f:
        shutil.copyfileobj(reference_video.file, out_f, length=1024 * 1024)

    try:
        dna = analyze_reference_video(
            str(ref_path),
            work_dir=str(work),
            gemini_api_key=_get_gemini_key(),
        )
        dna_dict = dna.to_dict()
        (work / "dna.json").write_text(json.dumps(dna_dict, indent=2), encoding="utf-8")
        return {"reference_cache_id": ref_id, "dna": dna_dict}
    except Exception as exc:
        shutil.rmtree(work, ignore_errors=True)
        raise HTTPException(status_code=400, detail=f"Could not analyze reference video: {exc}")


@app.post("/api/jobs")
def create_job(
    raw_clips: List[UploadFile] = File(...),
    title: str = Form("Untitled AiCUT Edit"),
    style_key: str = Form("viral_short"),
    aspect_ratio: str = Form("auto"),
    target_duration: str = Form("auto"),
    custom_prompt: str = Form(""),
    music_volume: float = Form(0.18),
    reference_cache_id: str = Form(""),
    music_library_id: str = Form(""),
    clip_configs: str = Form("[]"),
    studio_options: str = Form("{}"),
    reference_video: Optional[UploadFile] = File(None),
    music_file: Optional[UploadFile] = File(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    if not raw_clips:
        raise HTTPException(status_code=400, detail="Please upload at least one raw video clip.")

    job_id = f"cut_{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    job_dir = JOBS_DIR / job_id
    uploads_dir = job_dir / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)

    saved_clips: List[Dict[str, Any]] = []
    for idx, up in enumerate(raw_clips):
        fname = _safe_filename(up.filename or f"clip_{idx}.mp4", f"clip_{idx}.mp4")
        dest = uploads_dir / f"{idx:02d}_{fname}"
        with dest.open("wb") as out_f:
            shutil.copyfileobj(up.file, out_f, length=1024 * 1024)
        saved_clips.append({"filename": up.filename or fname, "path": str(dest), "mime_type": up.content_type or ""})
    verified_clips = _validate_and_store_uploaded_clips(saved_clips, job_dir, current_user, job_id)

    ref_path: Optional[str] = None
    pre_dna: Optional[Dict[str, Any]] = None

    if reference_video and reference_video.filename:
        rfname = _safe_filename(reference_video.filename, "reference.mp4")
        rdest = uploads_dir / f"ref_{rfname}"
        with rdest.open("wb") as out_f:
            shutil.copyfileobj(reference_video.file, out_f, length=1024 * 1024)
        ref_path = str(rdest)
    elif reference_cache_id.strip():
        cache_dir = REF_CACHE_DIR / re.sub(r"[^A-Za-z0-9_-]", "", reference_cache_id.strip())
        if cache_dir.exists():
            dna_file = cache_dir / "dna.json"
            if dna_file.exists():
                try:
                    pre_dna = json.loads(dna_file.read_text(encoding="utf-8"))
                except Exception:
                    pre_dna = None
            for p in cache_dir.iterdir():
                if p.is_file() and p.name != "dna.json" and not p.name.endswith(".wav"):
                    rdest = uploads_dir / f"ref_{p.name}"
                    shutil.copy2(p, rdest)
                    ref_path = str(rdest)
                    break

    music_path: Optional[str] = None
    if music_file and music_file.filename:
        mfname = _safe_filename(music_file.filename, "music.mp3")
        mdest = uploads_dir / f"music_{mfname}"
        with mdest.open("wb") as out_f:
            shutil.copyfileobj(music_file.file, out_f, length=1024 * 1024)
        music_path = str(mdest)
    elif music_library_id.strip():
        lib_p = resolve_builtin_music_path(re.sub(r"[^A-Za-z0-9_-]", "", music_library_id.strip()))
        if lib_p and lib_p.exists():
            mdest = uploads_dir / f"music_{lib_p.name}"
            shutil.copy2(lib_p, mdest)
            music_path = str(mdest)

    parsed_clip_cfgs = _parse_json_safe(clip_configs, [])
    parsed_studio_opts = _parse_json_safe(studio_options, {})

    job_title = (title or "").strip() or "Untitled AiCUT Edit"
    job_style = style_key if (style_key == "auto" or style_key in EDITING_STYLES) else "auto"
    create_project_record(
        db,
        user=current_user,
        project_id=job_id,
        title=job_title,
        style_key=job_style,
        aspect_ratio=aspect_ratio,
        target_duration=target_duration,
        custom_prompt=custom_prompt.strip(),
        status="queued",
        stage="Queued for AI processing...",
        progress=4,
    )
    for vc in verified_clips:
        register_media_asset(
            db,
            user=current_user,
            project_id=job_id,
            clip_index=vc["clip_index"],
            filename=vc["filename"],
            mime_type=vc["mime_type"],
            raw_storage_key=vc["storage_key"],
            file_size_bytes=vc["file_size_bytes"],
            duration_sec=vc["duration"],
            width=vc["width"],
            height=vc["height"],
            fps=vc["fps"],
            has_audio=vc["has_audio"],
        )

    meta = {
        "job_id": job_id,
        "user_id": current_user.id,
        "title": job_title,
        "style_key": job_style,
        "aspect_ratio": aspect_ratio,
        "target_duration": target_duration,
        "custom_prompt": custom_prompt.strip(),
        "music_volume": float(music_volume),
        "clip_configs": parsed_clip_cfgs,
        "studio_options": parsed_studio_opts,
        "clips": [{"filename": v["filename"], "path": v["path"]} for v in verified_clips],
        "reference_path": ref_path,
        "precomputed_reference_dna": pre_dna,
        "reference_dna": pre_dna,
        "music_path": music_path,
        "status": "queued",
        "stage": "Queued for AI processing...",
        "progress": 4,
        "created_at": time.time(),
        "updated_at": time.time(),
    }
    _write_job_meta(job_id, meta)
    JOB_QUEUE.submit(job_id, lambda: _run_edit_pipeline(job_id))
    return {"job_id": job_id, "user_id": current_user.id, "status": "queued"}


@app.post("/api/projects/{project_id}/complete-upload")
def complete_presigned_project_upload(
    project_id: str,
    payload: Dict[str, Any] = {},
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Finalizes direct object-storage presigned upload, validates duration & stream limits, and builds 540p proxies."""
    proj = require_user_project(project_id, current_user, db)
    assets = list(
        db.scalars(
            select(MediaAssetRecord)
            .where(MediaAssetRecord.project_id == proj.id, MediaAssetRecord.user_id == current_user.id)
            .order_by(MediaAssetRecord.clip_index)
        ).all()
    )
    if not assets:
        raise HTTPException(status_code=400, detail="Project has no registered media assets.")

    quota = get_tier_quota(current_user.plan_tier)
    storage = get_storage_adapter()
    job_dir = JOBS_DIR / proj.id
    uploads_dir = job_dir / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)

    clip_records: List[Dict[str, Any]] = []
    try:
        for ast in assets:
            if not storage.exists(ast.raw_storage_key):
                raise HTTPException(status_code=400, detail=f"Object '{ast.filename}' has not finished uploading.")
            dest = uploads_dir / f"{ast.clip_index:02d}_{_safe_filename(ast.filename)}"
            storage.download_file(ast.raw_storage_key, dest)
            info = validate_video_duration_and_stream(dest, quota)
            ast.file_size_bytes = dest.stat().st_size
            ast.duration_sec = float(info.duration)
            ast.width = int(info.width)
            ast.height = int(info.height)
            ast.fps = float(info.fps)
            ast.has_audio = bool(info.has_audio)
            clip_records.append({"filename": ast.filename, "path": str(dest)})
        db.commit()
    except HTTPException:
        storage.delete_prefix(f"users/{current_user.id}/projects/{proj.id}")
        shutil.rmtree(job_dir, ignore_errors=True)
        db.delete(proj)
        db.commit()
        raise

    meta = {
        "job_id": proj.id,
        "user_id": current_user.id,
        "title": proj.title,
        "style_key": str(payload.get("style_key") or proj.style_key or "auto"),
        "aspect_ratio": str(payload.get("aspect_ratio") or proj.aspect_ratio or "9:16"),
        "target_duration": proj.target_duration or "auto",
        "custom_prompt": proj.custom_prompt or "",
        "music_volume": 0.18,
        "clip_configs": [],
        "studio_options": {},
        "clips": clip_records,
        "status": "preparing",
        "stage": "Generating 540p scrubbing proxy & waveform peaks...",
        "progress": 12,
        "created_at": time.time(),
        "updated_at": time.time(),
    }
    _write_job_meta(proj.id, meta)
    JOB_QUEUE.submit(proj.id, lambda: _run_prepare_draft_pipeline(proj.id))
    return {"job_id": proj.id, "project_id": proj.id, "status": "preparing", "redirect_url": f"/studio?project={proj.id}"}


@app.post("/api/projects/import")
def import_project_media(
    raw_clips: List[UploadFile] = File(...),
    title: str = Form(""),
    style_key: str = Form("auto"),
    aspect_ratio: str = Form("9:16"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Authenticated hero drag-and-drop onboarding: validates tier limits, stores clips, builds 540p proxies & returns Studio redirect."""
    if not raw_clips:
        raise HTTPException(status_code=400, detail="Please drop at least one video file.")

    job_id = f"proj_{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    job_dir = JOBS_DIR / job_id
    uploads_dir = job_dir / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)

    saved_clips: List[Dict[str, Any]] = []
    for idx, up in enumerate(raw_clips):
        fname = _safe_filename(up.filename or f"clip_{idx}.mp4", f"clip_{idx}.mp4")
        dest = uploads_dir / f"{idx:02d}_{fname}"
        with dest.open("wb") as out_f:
            shutil.copyfileobj(up.file, out_f, length=1024 * 1024)
        saved_clips.append({"filename": up.filename or fname, "path": str(dest), "mime_type": up.content_type or ""})
    verified_clips = _validate_and_store_uploaded_clips(saved_clips, job_dir, current_user, job_id)

    first_stem = Path(verified_clips[0]["filename"]).stem.replace("_", " ").strip()
    proj_title = (title or "").strip() or (f"{first_stem[:42]} Edit" if first_stem else "New Studio Project")
    proj_style = style_key if (style_key == "auto" or style_key in EDITING_STYLES) else "auto"
    proj_aspect = aspect_ratio if aspect_ratio in ASPECT_DIMENSIONS or aspect_ratio == "auto" else "9:16"

    create_project_record(
        db,
        user=current_user,
        project_id=job_id,
        title=proj_title,
        style_key=proj_style,
        aspect_ratio=proj_aspect,
        status="preparing",
        stage="Generating 540p scrubbing proxy & waveform peaks...",
        progress=12,
    )
    for vc in verified_clips:
        register_media_asset(
            db,
            user=current_user,
            project_id=job_id,
            clip_index=vc["clip_index"],
            filename=vc["filename"],
            mime_type=vc["mime_type"],
            raw_storage_key=vc["storage_key"],
            file_size_bytes=vc["file_size_bytes"],
            duration_sec=vc["duration"],
            width=vc["width"],
            height=vc["height"],
            fps=vc["fps"],
            has_audio=vc["has_audio"],
        )

    meta = {
        "job_id": job_id,
        "user_id": current_user.id,
        "title": proj_title,
        "style_key": proj_style,
        "aspect_ratio": proj_aspect,
        "target_duration": "auto",
        "custom_prompt": "",
        "music_volume": 0.18,
        "clip_configs": [],
        "studio_options": {},
        "clips": [{"filename": v["filename"], "path": v["path"]} for v in verified_clips],
        "status": "preparing",
        "stage": "Generating 540p scrubbing proxy & waveform peaks...",
        "progress": 12,
        "created_at": time.time(),
        "updated_at": time.time(),
    }
    _write_job_meta(job_id, meta)
    JOB_QUEUE.submit(job_id, lambda: _run_prepare_draft_pipeline(job_id))
    return {"job_id": job_id, "user_id": current_user.id, "status": "preparing", "redirect_url": f"/studio?project={job_id}"}


def _ensure_local_job_artifact(local_path: Path, storage_key: Optional[str]) -> Path:
    if not local_path.exists() and storage_key:
        storage = get_storage_adapter()
        if storage.exists(storage_key):
            local_path.parent.mkdir(parents=True, exist_ok=True)
            storage.download_file(storage_key, local_path)
    return local_path


def _start_draft_job_impl(job_id: str, payload: Dict[str, Any], current_user: User, db: Session) -> Dict[str, Any]:
    proj = require_user_project(job_id, current_user, db)
    meta = _read_job_meta(proj.id)
    if not meta:
        raise HTTPException(status_code=404, detail="Draft project not found.")
    clip_recs = ensure_local_raw_clips(proj.id, current_user.id, list(meta.get("clips") or []))
    if not clip_recs:
        raise HTTPException(status_code=400, detail="Project has no imported raw clips.")

    style_key = str(payload.get("style_key") or meta.get("style_key") or "auto")
    ref_cache_id = str(payload.get("reference_cache_id") or "").strip()
    ref_path = meta.get("reference_path")
    pre_dna = meta.get("precomputed_reference_dna")
    if ref_cache_id:
        cdir = REF_CACHE_DIR / re.sub(r"[^A-Za-z0-9_-]", "", ref_cache_id)
        if cdir.exists():
            dna_f = cdir / "dna.json"
            if dna_f.exists():
                try:
                    pre_dna = json.loads(dna_f.read_text(encoding="utf-8"))
                except Exception:
                    pass
            for p in cdir.iterdir():
                if p.is_file() and p.name != "dna.json" and not p.name.endswith(".wav"):
                    uploads = JOBS_DIR / proj.id / "uploads"
                    uploads.mkdir(parents=True, exist_ok=True)
                    rdest = uploads / f"ref_{p.name}"
                    shutil.copy2(p, rdest)
                    ref_path = str(rdest)
                    break

    music_path = meta.get("music_path")
    music_lib_id = str(payload.get("music_library_id") or "").strip()
    if music_lib_id:
        libp = resolve_builtin_music_path(re.sub(r"[^A-Za-z0-9_-]", "", music_lib_id))
        if libp and libp.exists():
            uploads = JOBS_DIR / proj.id / "uploads"
            uploads.mkdir(parents=True, exist_ok=True)
            mdest = uploads / f"music_{libp.name}"
            shutil.copy2(libp, mdest)
            music_path = str(mdest)

    meta.update({
        "user_id": current_user.id,
        "clips": clip_recs,
        "title": str(payload.get("title") or meta.get("title") or "AiCUT Studio Edit"),
        "style_key": style_key if (style_key == "auto" or style_key in EDITING_STYLES) else "auto",
        "aspect_ratio": str(payload.get("aspect_ratio") or meta.get("aspect_ratio") or "auto"),
        "target_duration": str(payload.get("target_duration") or meta.get("target_duration") or "auto"),
        "custom_prompt": str(payload.get("custom_prompt") if "custom_prompt" in payload else meta.get("custom_prompt") or ""),
        "music_volume": float(payload.get("music_volume", meta.get("music_volume", 0.18))),
        "clip_configs": payload.get("clip_configs") if isinstance(payload.get("clip_configs"), list) else meta.get("clip_configs", []),
        "studio_options": payload.get("studio_options") if isinstance(payload.get("studio_options"), dict) else meta.get("studio_options", {}),
        "reference_path": ref_path,
        "precomputed_reference_dna": pre_dna,
        "reference_dna": pre_dna,
        "music_path": music_path,
        "status": "queued",
        "stage": "Queued for AI processing...",
        "progress": 6,
    })
    _write_job_meta(proj.id, meta)
    JOB_QUEUE.submit(proj.id, lambda: _run_edit_pipeline(proj.id))
    return {"job_id": proj.id, "user_id": current_user.id, "status": "queued"}


@app.post("/api/jobs/{job_id}/start-draft")
def start_draft_job(
    job_id: str,
    payload: Dict[str, Any],
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Starts full AI editing & mastering on an already-imported draft project without re-uploading clips."""
    return _start_draft_job_impl(job_id, payload, current_user, db)


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job_endpoint(
    job_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    proj = require_user_project(job_id, current_user, db)
    ok = JOB_QUEUE.cancel_job(proj.id)
    if not ok:
        raise HTTPException(status_code=404, detail="Job not found.")
    return {"job_id": proj.id, "cancelled": True}


@app.get("/api/queue")
def get_queue_status(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    snap = JOB_QUEUE.get_queue_snapshot()
    owned_ids = set(db.scalars(select(ProjectRecord.id).where(ProjectRecord.user_id == current_user.id)).all())
    snap["active_ids"] = [jid for jid in (snap.get("active_ids") or []) if jid in owned_ids]
    snap["active_count"] = len(snap["active_ids"])
    return snap


@app.post("/api/jobs/{job_id}/reedit")
def reedit_job(
    job_id: str,
    payload: Dict[str, Any],
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    src_proj = require_user_project(job_id, current_user, db)
    src_meta = _read_job_meta(src_proj.id)
    if not src_meta:
        raise HTTPException(status_code=404, detail="Original project not found.")

    src_clips = ensure_local_raw_clips(src_proj.id, current_user.id, list(src_meta.get("clips") or []))
    new_id = f"cut_{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    new_dir = JOBS_DIR / new_id
    new_uploads = new_dir / "uploads"
    new_uploads.mkdir(parents=True, exist_ok=True)

    raw_saved: List[Dict[str, Any]] = []
    for rec in src_clips:
        src_p = Path(rec["path"])
        if src_p.exists():
            dst_p = new_uploads / src_p.name
            shutil.copy2(src_p, dst_p)
            raw_saved.append({
                "filename": rec.get("filename") or src_p.name,
                "path": str(dst_p),
                "mime_type": rec.get("mime_type") or "",
            })

    if not raw_saved:
        shutil.rmtree(new_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail="Source raw clips are no longer available.")

    verified_clips = _validate_and_store_uploaded_clips(raw_saved, new_dir, current_user, new_id)

    new_ref: Optional[str] = None
    if src_meta.get("reference_path") and Path(src_meta["reference_path"]).exists():
        rp = Path(src_meta["reference_path"])
        dst_r = new_uploads / rp.name
        shutil.copy2(rp, dst_r)
        new_ref = str(dst_r)

    new_music: Optional[str] = None
    if src_meta.get("music_path") and Path(src_meta["music_path"]).exists():
        mp = Path(src_meta["music_path"])
        dst_m = new_uploads / mp.name
        shutil.copy2(mp, dst_m)
        new_music = str(dst_m)

    style_key = str(payload.get("style_key") or src_meta.get("style_key") or "auto")
    safe_style = style_key if (style_key == "auto" or style_key in EDITING_STYLES) else "auto"
    proj_title = str(payload.get("title") or src_meta.get("title") or "AiCUT Re-Edit")
    proj_aspect = str(payload.get("aspect_ratio") or src_meta.get("aspect_ratio") or "auto")
    proj_target_dur = str(payload.get("target_duration") or src_meta.get("target_duration") or "auto")
    proj_prompt = str(payload.get("custom_prompt") if "custom_prompt" in payload else src_meta.get("custom_prompt") or "")
    clip_cfgs = payload.get("clip_configs") if isinstance(payload.get("clip_configs"), list) else src_meta.get("clip_configs", [])
    studio_opts = payload.get("studio_options") if isinstance(payload.get("studio_options"), dict) else src_meta.get("studio_options", {})

    create_project_record(
        db,
        user=current_user,
        project_id=new_id,
        title=proj_title,
        style_key=safe_style,
        aspect_ratio=proj_aspect,
        target_duration=proj_target_dur,
        custom_prompt=proj_prompt,
        status="queued",
        stage="Queued for re-edit...",
        progress=6,
    )
    for vc in verified_clips:
        register_media_asset(
            db,
            user=current_user,
            project_id=new_id,
            clip_index=vc["clip_index"],
            filename=vc["filename"],
            mime_type=vc["mime_type"],
            raw_storage_key=vc["storage_key"],
            file_size_bytes=vc["file_size_bytes"],
            duration_sec=vc["duration"],
            width=vc["width"],
            height=vc["height"],
            fps=vc["fps"],
            has_audio=vc["has_audio"],
        )

    meta = {
        "job_id": new_id,
        "user_id": current_user.id,
        "title": proj_title,
        "style_key": safe_style,
        "aspect_ratio": proj_aspect,
        "target_duration": proj_target_dur,
        "custom_prompt": proj_prompt,
        "music_volume": float(payload.get("music_volume", src_meta.get("music_volume", 0.18))),
        "clip_configs": clip_cfgs,
        "studio_options": studio_opts,
        "clips": [{"filename": v["filename"], "path": v["path"]} for v in verified_clips],
        "reference_path": new_ref,
        "precomputed_reference_dna": src_meta.get("reference_dna"),
        "reference_dna": src_meta.get("reference_dna"),
        "music_path": new_music,
        "status": "queued",
        "stage": "Queued for re-edit...",
        "progress": 6,
        "created_at": time.time(),
        "updated_at": time.time(),
    }
    _write_job_meta(new_id, meta)
    JOB_QUEUE.submit(new_id, lambda: _run_edit_pipeline(new_id))
    return {"job_id": new_id, "user_id": current_user.id, "status": "queued"}


@app.post("/api/ai-variants")
def generate_ai_variants_endpoint(
    payload: Dict[str, Any],
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """
    Transcribes once (user+SHA-256 cached faster-whisper) and returns 4 distinct ProjectEDL edit presets
    in a single LLM call so users can switch live browser previews with zero cloud re-render cost.
    """
    if not isinstance(payload, dict) or not str(payload.get("job_id") or "").strip():
        raise HTTPException(status_code=422, detail="Missing required 'job_id'.")
    proj = require_user_project(str(payload["job_id"]).strip(), current_user, db)
    safe_id = proj.id
    meta = _read_job_meta(safe_id)
    if not meta:
        raise HTTPException(status_code=404, detail="Project not found.")
    clip_records = ensure_local_raw_clips(safe_id, current_user.id, list(meta.get("clips") or []))
    if not clip_records:
        raise HTTPException(status_code=400, detail="Project has no imported raw clips.")

    aspect_req = str(payload.get("aspect_ratio") or meta.get("aspect_ratio") or "auto").strip()
    custom_prompt = str(payload.get("custom_prompt") if "custom_prompt" in payload else meta.get("custom_prompt") or "").strip()
    force_refresh = bool(payload.get("force_refresh", False))

    job_dir = JOBS_DIR / safe_id
    variants_path = job_dir / "ai_variants.json"
    req_hash = hashlib.sha256(f"{aspect_req}|{custom_prompt}".encode("utf-8")).hexdigest()[:12]

    if not force_refresh:
        cached = None
        if variants_path.exists():
            try:
                cached = json.loads(variants_path.read_text(encoding="utf-8"))
            except Exception:
                cached = None
        elif proj.variants_json:
            try:
                cached = json.loads(proj.variants_json)
            except Exception:
                cached = None
        if isinstance(cached, dict) and cached.get("prompt_hash") == req_hash and len(cached.get("variants") or []) == 4:
            return {**cached, "cached": True, "llm_calls": 0}

    studio_opts = StudioOptions.from_dict(payload.get("studio_options") if isinstance(payload.get("studio_options"), dict) else meta.get("studio_options"))
    result = generate_ai_style_variants(
        project_id=safe_id,
        title=str(payload.get("title") or meta.get("title") or "AiCUT Studio Project"),
        clip_records=clip_records,
        work_dir=str(job_dir / "work"),
        aspect_ratio=aspect_req,
        custom_prompt=custom_prompt,
        gemini_api_key=_get_gemini_key(),
        studio_options=studio_opts,
        user_id=current_user.id,
    )

    raw_clips = result.get("raw_clips") or []
    for idx, rc in enumerate(raw_clips):
        if idx < len(clip_records):
            clip_records[idx]["sha256"] = rc.get("sha256", "")
            clip_records[idx]["proxy_path"] = rc.get("proxy_path", "")
            clip_records[idx]["proxy_url"] = rc.get("proxy_url", "")
    merged_timings = dict(meta.get("timings") or {})
    if isinstance(result.get("timings"), dict) and "transcribe_ms" in result["timings"]:
        merged_timings["transcribe_ms"] = result["timings"]["transcribe_ms"]
    _update_job(safe_id, clips=clip_records, raw_clips=raw_clips, timings=merged_timings)
    sync_prepared_media_to_db_and_storage(job_id=safe_id, user_id=current_user.id, summaries=raw_clips)
    sync_variants_to_db(safe_id, current_user.id, result)

    try:
        variants_path.write_text(json.dumps(result, indent=2), encoding="utf-8")
        default_edl_p = job_dir / "project_edl.json"
        if not default_edl_p.exists() and result.get("variants"):
            default_edl_p.write_text(json.dumps(result["variants"][0], indent=2), encoding="utf-8")
    except Exception:
        pass

    return {**result, "cached": False}


@app.get("/api/jobs/{job_id}/variants")
def get_job_variants(
    job_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    proj = require_user_project(job_id, current_user, db)
    variants_path = JOBS_DIR / proj.id / "ai_variants.json"
    if variants_path.exists():
        return json.loads(variants_path.read_text(encoding="utf-8"))
    if proj.variants_json:
        return json.loads(proj.variants_json)
    raise HTTPException(status_code=404, detail="AI style variants not generated yet.")


@app.get("/api/jobs/{job_id}/edl")
def get_job_edl(
    job_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Returns the strongly-typed unified ProjectEDL for this job."""
    proj = require_user_project(job_id, current_user, db)
    edl_path = JOBS_DIR / proj.id / "project_edl.json"
    if edl_path.exists():
        try:
            return json.loads(edl_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    if proj.project_edl_json:
        try:
            return json.loads(proj.project_edl_json)
        except Exception:
            pass
    plan_file = JOBS_DIR / proj.id / "edit_plan.json"
    if not plan_file.exists():
        raise HTTPException(status_code=404, detail="ProjectEDL is not available yet.")
    plan = EditPlan.from_dict(json.loads(plan_file.read_text(encoding="utf-8")))
    meta = _read_job_meta(proj.id) or {}
    return edit_plan_to_project_edl(plan, clips_meta=meta.get("raw_clips") or []).model_dump()


@app.post("/api/jobs/{job_id}/ai-diff")
def generate_ai_edl_diff(
    job_id: str,
    payload: Dict[str, Any],
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Generates a previewable non-destructive EDL diff from natural-language AI commands."""
    proj = require_user_project(job_id, current_user, db)
    safe_id = proj.id
    meta = _read_job_meta(safe_id)
    if not meta:
        raise HTTPException(status_code=404, detail="Job not found.")

    base_edl_raw = payload.get("edl")
    if isinstance(base_edl_raw, dict):
        try:
            base_edl = ProjectEDL(**base_edl_raw)
        except (ValidationError, ValueError, TypeError) as exc:
            raise HTTPException(status_code=422, detail=f"Invalid base EDL payload: {exc}")
    else:
        edl_path = JOBS_DIR / safe_id / "project_edl.json"
        if edl_path.exists():
            base_edl = ProjectEDL(**json.loads(edl_path.read_text(encoding="utf-8")))
        elif proj.project_edl_json:
            base_edl = ProjectEDL(**json.loads(proj.project_edl_json))
        else:
            plan_path = JOBS_DIR / safe_id / "edit_plan.json"
            if not plan_path.exists():
                raise HTTPException(status_code=400, detail="Project EDL is not initialized yet.")
            plan = EditPlan.from_dict(json.loads(plan_path.read_text(encoding="utf-8")))
            base_edl = edit_plan_to_project_edl(plan, clips_meta=meta.get("raw_clips") or [])

    prompt = str(payload.get("prompt") or "").strip()
    style_key = str(payload.get("style_key") or "").strip()
    target_duration = str(payload.get("target_duration") or "").strip()
    proposed, diff = propose_edl_ai_diff(
        base_edl=base_edl,
        prompt=prompt,
        style_key=style_key,
        target_duration=target_duration,
        gemini_api_key=_get_gemini_key(),
    )
    return {
        "diff": diff,
        "proposed_edl": proposed.model_dump(),
    }


def _apply_custom_cuts_impl(
    job_id: str,
    payload: Dict[str, Any],
    current_user: User,
    db: Session,
) -> Dict[str, Any]:
    proj = require_user_project(job_id, current_user, db)
    safe_id = proj.id
    meta = _read_job_meta(safe_id)
    if not meta:
        raise HTTPException(status_code=404, detail="Job not found.")

    clip_recs = ensure_local_raw_clips(safe_id, current_user.id, list(meta.get("clips") or []))
    meta["clips"] = clip_recs

    edl_payload = payload.get("edl")
    if isinstance(edl_payload, dict) and "segments" in edl_payload:
        if not edl_payload.get("segments"):
            raise HTTPException(status_code=400, detail="ProjectEDL must include at least one segment.")
        try:
            edl_obj = ProjectEDL(**edl_payload)
            for seg in edl_obj.segments:
                if (not seg.clip_path or not Path(seg.clip_path).exists()) and 0 <= seg.clip_index < len(clip_recs):
                    seg.clip_path = str(clip_recs[seg.clip_index].get("path") or seg.clip_path)
            updated_plan = project_edl_to_edit_plan(edl_obj)
        except (ValidationError, ValueError, TypeError) as exc:
            raise HTTPException(status_code=422, detail=f"Invalid EDL payload: {exc}")
        if not updated_plan.segments:
            raise HTTPException(status_code=400, detail="Keep at least one active segment (0.25s+) before rendering.")
    else:
        plan_file = JOBS_DIR / safe_id / "edit_plan.json"
        if not plan_file.exists():
            raise HTTPException(status_code=400, detail="Editable timeline plan is not ready yet.")

        edited_cuts = payload.get("cuts")
        if not isinstance(edited_cuts, list) or not edited_cuts:
            raise HTTPException(status_code=400, detail="Please provide at least one timeline cut.")
        for idx, c in enumerate(edited_cuts):
            if not isinstance(c, dict):
                raise HTTPException(status_code=422, detail=f"Invalid cut entry at index {idx}.")
            st = float(c.get("source_start", 0.0))
            en = float(c.get("source_end", 0.0))
            spd = float(c.get("speed_factor", 1.0))
            if st < 0 or en <= st or spd <= 0:
                raise HTTPException(
                    status_code=422,
                    detail=f"Invalid timestamps/speed in cut #{idx + 1}: start={st}, end={en}, speed={spd}.",
                )

        base_plan = EditPlan.from_dict(json.loads(plan_file.read_text(encoding="utf-8")))
        clip_lookup: Dict[int, Dict[str, Any]] = {}
        raw_by_idx = {r["clip_index"]: r for r in meta.get("raw_clips", []) if isinstance(r, dict)}
        for idx, rec in enumerate(clip_recs):
            info = raw_by_idx.get(idx, {})
            clip_lookup[idx] = {
                "path": rec["path"],
                "filename": rec.get("filename") or Path(rec["path"]).name,
                "duration": float(info.get("duration") or 9999.0),
            }

        try:
            updated_plan = rebuild_edit_plan_from_cuts(
                base_plan=base_plan,
                edited_cuts=edited_cuts,
                clip_lookup=clip_lookup,
                updates=payload.get("updates") if isinstance(payload.get("updates"), dict) else {},
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    meta["user_id"] = current_user.id
    meta["title"] = updated_plan.title
    meta["status"] = "processing"
    meta["stage"] = f"Applying {len(updated_plan.segments)} custom cut(s)..."
    meta["progress"] = 50
    meta["updated_at"] = time.time()
    _write_job_meta(safe_id, meta)

    JOB_QUEUE.submit(safe_id, lambda: _run_apply_cuts_pipeline(safe_id, updated_plan))
    return {"job_id": safe_id, "user_id": current_user.id, "status": "processing", "segments": len(updated_plan.segments)}


@app.post("/api/jobs/{job_id}/apply-cuts")
def apply_custom_cuts(
    job_id: str,
    payload: Dict[str, Any],
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Re-renders final_edit.mp4 from user-edited timeline cuts or full unified ProjectEDL."""
    return _apply_custom_cuts_impl(job_id, payload, current_user, db)


@app.post("/api/render")
def render_job_endpoint(
    payload: Dict[str, Any],
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Unified async render trigger: accepts an existing job_id + optional ProjectEDL/cuts/preset overrides."""
    if not isinstance(payload, dict) or not str(payload.get("job_id") or "").strip():
        raise HTTPException(status_code=422, detail="Missing required 'job_id' in render request.")
    job_id = str(payload["job_id"]).strip()
    proj = require_user_project(job_id, current_user, db)

    if isinstance(payload.get("edl"), dict) or isinstance(payload.get("cuts"), list):
        return _apply_custom_cuts_impl(proj.id, payload, current_user, db)
    return _start_draft_job_impl(proj.id, payload, current_user, db)


@app.get("/api/jobs")
async def list_jobs(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    rows = list(
        db.scalars(
            select(ProjectRecord)
            .where(ProjectRecord.user_id == current_user.id)
            .order_by(ProjectRecord.created_at.desc())
            .limit(50)
        ).all()
    )
    return {"jobs": [serialize_project_summary(p) for p in rows]}


@app.get("/api/jobs/{job_id}")
async def get_job(
    job_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    proj = require_user_project(job_id, current_user, db)
    meta = _read_job_meta(proj.id)
    if meta:
        meta["user_id"] = proj.user_id
        meta["expires_at"] = proj.expires_at.isoformat() if proj.expires_at else None
        return meta
    return serialize_project_summary(proj)


@app.delete("/api/jobs/{job_id}")
async def delete_job(
    job_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    proj = require_user_project(job_id, current_user, db)
    safe_id = proj.id
    JOB_QUEUE.cancel_job(safe_id)
    with JOB_QUEUE._lock:
        JOB_QUEUE._active_jobs.pop(safe_id, None)

    storage = get_storage_adapter()
    storage.delete_prefix(f"users/{current_user.id}/projects/{safe_id}")

    assets = list(db.scalars(select(MediaAssetRecord).where(MediaAssetRecord.project_id == safe_id)).all())
    for asset in assets:
        if asset.raw_storage_key:
            storage.delete_key(asset.raw_storage_key)
        if asset.proxy_storage_key and asset.sha256:
            other = db.scalar(
                select(MediaAssetRecord).where(
                    MediaAssetRecord.user_id == current_user.id,
                    MediaAssetRecord.sha256 == asset.sha256,
                    MediaAssetRecord.project_id != safe_id,
                )
            )
            if not other:
                storage.delete_key(asset.proxy_storage_key)
                safe_uid = re.sub(r"[^A-Za-z0-9_-]", "", str(current_user.id))
                ucache = CACHE_ROOT / f"u_{safe_uid}" / asset.sha256
                if ucache.exists():
                    shutil.rmtree(ucache, ignore_errors=True)

    job_dir = JOBS_DIR / safe_id
    if job_dir.exists():
        shutil.rmtree(job_dir, ignore_errors=True)

    db.delete(proj)
    db.commit()
    return {"deleted": True, "job_id": safe_id}


@app.get("/api/media/proxy/{sha256}")
async def stream_cached_proxy(
    sha256: str,
    request: Request,
    current_user: User = Depends(get_media_user),
    db: Session = Depends(get_db),
):
    """Streams user-scoped cached 540p H.264 scrubbing proxy by SHA-256 hash with ownership verification."""
    safe_sha = re.sub(r"[^a-fA-F0-9]", "", sha256)
    if len(safe_sha) < 16:
        raise HTTPException(status_code=404, detail="Invalid media proxy hash.")

    owned = db.scalar(
        select(MediaAssetRecord).where(
            MediaAssetRecord.user_id == current_user.id,
            MediaAssetRecord.sha256 == safe_sha,
        )
    )
    if not owned:
        raise HTTPException(status_code=403, detail="Access denied: you do not own this media asset.")

    safe_uid = re.sub(r"[^A-Za-z0-9_-]", "", str(current_user.id))
    proxy_p = CACHE_ROOT / f"u_{safe_uid}" / safe_sha / "proxy_540p.mp4"
    _ensure_local_job_artifact(proxy_p, owned.proxy_storage_key)
    return _stream_video_file(proxy_p, request)


@app.get("/api/jobs/{job_id}/thumbnail")
async def get_thumbnail(
    job_id: str,
    current_user: User = Depends(get_media_user),
    db: Session = Depends(get_db),
) -> FileResponse:
    proj = require_user_project(job_id, current_user, db)
    thumb = _ensure_local_job_artifact(JOBS_DIR / proj.id / "thumbnail.jpg", proj.output_thumbnail_key)
    if not thumb.exists():
        raise HTTPException(status_code=404, detail="Thumbnail not available.")
    return FileResponse(str(thumb), media_type="image/jpeg")


def _stream_video_file(video_path: Path, request: Request, download_name: str = ""):
    if not video_path.exists():
        raise HTTPException(status_code=404, detail="Video file not available.")

    if download_name:
        return FileResponse(str(video_path), media_type="video/mp4", filename=download_name)

    file_size = video_path.stat().st_size
    range_header = request.headers.get("range")
    if not range_header:
        return FileResponse(str(video_path), media_type="video/mp4")

    match = re.match(r"bytes=(\d+)-(\d*)", range_header.strip())
    if not match:
        return FileResponse(str(video_path), media_type="video/mp4")

    start = int(match.group(1))
    end = int(match.group(2)) if match.group(2) else file_size - 1
    end = min(end, file_size - 1)
    if start > end or start >= file_size:
        return JSONResponse({"detail": "Requested range not satisfiable"}, status_code=416)

    chunk_len = end - start + 1

    def iter_range():
        with video_path.open("rb") as f:
            f.seek(start)
            remaining = chunk_len
            while remaining > 0:
                buf = f.read(min(1024 * 256, remaining))
                if not buf:
                    break
                remaining -= len(buf)
                yield buf

    headers = {
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Accept-Ranges": "bytes",
        "Content-Length": str(chunk_len),
    }
    return StreamingResponse(
        iter_range(),
        status_code=206,
        media_type="video/mp4",
        headers=headers,
    )


@app.get("/api/jobs/{job_id}/video")
async def stream_video(
    job_id: str,
    request: Request,
    download: int = 0,
    current_user: User = Depends(get_media_user),
    db: Session = Depends(get_db),
):
    proj = require_user_project(job_id, current_user, db)
    video_path = _ensure_local_job_artifact(JOBS_DIR / proj.id / "final_edit.mp4", proj.output_video_key)
    dl_name = ""
    if download:
        meta = _read_job_meta(proj.id) or {}
        dl_name = _safe_filename(meta.get("title") or proj.title or proj.id, "AiCUT_edit") + ".mp4"
    return _stream_video_file(video_path, request, download_name=dl_name)


@app.get("/api/jobs/{job_id}/raw/{clip_index}")
async def stream_raw_clip(
    job_id: str,
    clip_index: int,
    request: Request,
    proxy: int = 1,
    current_user: User = Depends(get_media_user),
    db: Session = Depends(get_db),
):
    proj = require_user_project(job_id, current_user, db)
    meta = _read_job_meta(proj.id) or {}
    clips = meta.get("clips") or []
    asset = db.scalar(
        select(MediaAssetRecord).where(
            MediaAssetRecord.project_id == proj.id,
            MediaAssetRecord.user_id == current_user.id,
            MediaAssetRecord.clip_index == clip_index,
        )
    )
    if clip_index < 0 or (clip_index >= len(clips) and not asset):
        raise HTTPException(status_code=404, detail="Raw clip not found.")

    rec = clips[clip_index] if clip_index < len(clips) else {}
    if proxy:
        if rec.get("proxy_path") and Path(rec["proxy_path"]).exists():
            return _stream_video_file(Path(rec["proxy_path"]), request)
        if asset and asset.sha256:
            safe_uid = re.sub(r"[^A-Za-z0-9_-]", "", str(current_user.id))
            proxy_p = _ensure_local_job_artifact(
                CACHE_ROOT / f"u_{safe_uid}" / asset.sha256 / "proxy_540p.mp4",
                asset.proxy_storage_key,
            )
            if proxy_p.exists():
                return _stream_video_file(proxy_p, request)

    hydrated = ensure_local_raw_clips(proj.id, current_user.id, list(clips) if clips else [{"clip_index": clip_index, "filename": asset.filename if asset else "clip.mp4", "path": ""}])
    target_rec = hydrated[clip_index] if clip_index < len(hydrated) else hydrated[0]
    return _stream_video_file(Path(target_rec["path"]), request)


@app.get("/api/jobs/{job_id}/subtitles.srt")
async def download_srt(
    job_id: str,
    current_user: User = Depends(get_media_user),
    db: Session = Depends(get_db),
):
    proj = require_user_project(job_id, current_user, db)
    srt_path = _ensure_local_job_artifact(JOBS_DIR / proj.id / "subtitles.srt", proj.subtitles_srt_key)
    if not srt_path.exists():
        raise HTTPException(status_code=404, detail="SRT subtitles not available for this job.")
    meta = _read_job_meta(proj.id) or {}
    fname = _safe_filename(meta.get("title") or proj.title or proj.id, "AiCUT_captions") + ".srt"
    return Response(
        content=srt_path.read_text(encoding="utf-8"),
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.get("/api/jobs/{job_id}/timeline.fcpxml")
async def download_fcpxml(
    job_id: str,
    current_user: User = Depends(get_media_user),
    db: Session = Depends(get_db),
):
    proj = require_user_project(job_id, current_user, db)
    xml_path = _ensure_local_job_artifact(JOBS_DIR / proj.id / "timeline.fcpxml", proj.timeline_xml_key)
    if not xml_path.exists():
        raise HTTPException(status_code=404, detail="FCPXML timeline not available for this job.")
    meta = _read_job_meta(proj.id) or {}
    fname = _safe_filename(meta.get("title") or proj.title or proj.id, "AiCUT_timeline") + ".fcpxml"
    return Response(
        content=xml_path.read_text(encoding="utf-8"),
        media_type="application/xml; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.get("/api/jobs/{job_id}/report.json")
async def download_report(
    job_id: str,
    current_user: User = Depends(get_media_user),
    db: Session = Depends(get_db),
):
    proj = require_user_project(job_id, current_user, db)
    rep_path = JOBS_DIR / proj.id / "edit_report.json"
    meta = _read_job_meta(proj.id) or {}
    fname = _safe_filename(meta.get("title") or proj.title or proj.id, "AiCUT_report") + "_report.json"
    if rep_path.exists():
        return Response(
            content=rep_path.read_text(encoding="utf-8"),
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    if proj.report_json:
        return Response(
            content=proj.report_json,
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )
    raise HTTPException(status_code=404, detail="Edit report not available for this job.")
