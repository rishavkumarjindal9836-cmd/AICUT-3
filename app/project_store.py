from __future__ import annotations

import json
import re
import time
import uuid
from datetime import timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from engine.cleanup import purge_job_temp_chunks
from engine.config import BASE_DIR, get_tier_quota
from engine.database import MediaAssetRecord, ProjectRecord, User, db_session, utcnow
from engine.edl import ProjectEDL
from engine.storage import get_storage_adapter

JOBS_DIR = BASE_DIR / "data" / "jobs"


def _safe_id(raw_id: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "", raw_id or "")


def require_user_project(job_id: str, user: User, db: Session) -> ProjectRecord:
    """Strictly verifies that a project exists and belongs to `user.id` (403 on cross-user access)."""
    safe = _safe_id(job_id)
    if not safe:
        raise HTTPException(status_code=404, detail="Project not found.")
    proj = db.scalar(select(ProjectRecord).where(ProjectRecord.id == safe))
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found.")
    if proj.user_id != user.id:
        raise HTTPException(status_code=403, detail="Access denied: you do not own this project.")
    return proj


def create_project_record(
    db: Session,
    *,
    user: User,
    project_id: str,
    title: str,
    style_key: str = "auto",
    aspect_ratio: str = "9:16",
    target_duration: str = "auto",
    custom_prompt: str = "",
    status: str = "preparing",
    stage: str = "",
    progress: int = 0,
) -> ProjectRecord:
    quota = get_tier_quota(user.plan_tier)
    now = utcnow()
    expires_at = now + timedelta(hours=user.retention_hours or quota.retention_hours)
    proj = ProjectRecord(
        id=project_id,
        user_id=user.id,
        title=title[:255] or "AiCUT Project",
        style_key=style_key,
        aspect_ratio=aspect_ratio,
        target_duration=target_duration,
        custom_prompt=custom_prompt,
        status=status,
        stage=stage,
        progress=progress,
        expires_at=expires_at,
    )
    db.add(proj)
    db.commit()
    db.refresh(proj)
    return proj


def register_media_asset(
    db: Session,
    *,
    user: User,
    project_id: str,
    clip_index: int,
    filename: str,
    mime_type: str,
    raw_storage_key: str,
    sha256: str = "",
    file_size_bytes: int = 0,
    duration_sec: float = 0.0,
    width: int = 0,
    height: int = 0,
    fps: float = 30.0,
    has_audio: bool = True,
) -> MediaAssetRecord:
    quota = get_tier_quota(user.plan_tier)
    expires_at = utcnow() + timedelta(hours=user.retention_hours or quota.retention_hours)
    rec = MediaAssetRecord(
        id=f"ast_{uuid.uuid4().hex[:16]}",
        user_id=user.id,
        project_id=project_id,
        clip_index=clip_index,
        filename=filename[:255],
        mime_type=mime_type,
        sha256=sha256,
        file_size_bytes=int(file_size_bytes),
        duration_sec=float(duration_sec),
        width=int(width),
        height=int(height),
        fps=float(fps),
        has_audio=bool(has_audio),
        raw_storage_key=raw_storage_key,
        expires_at=expires_at,
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return rec


def sync_meta_snapshot_to_db(job_id: str, meta: Dict[str, Any]) -> None:
    """Mirrors job queue status updates cleanly into SQLAlchemy ProjectRecord."""
    safe = _safe_id(job_id)
    if not safe:
        return
    try:
        with db_session() as db:
            proj = db.scalar(select(ProjectRecord).where(ProjectRecord.id == safe))
            if not proj:
                return
            if "title" in meta and meta["title"]:
                proj.title = str(meta["title"])[:255]
            if "style_key" in meta and meta["style_key"]:
                proj.style_key = str(meta["style_key"])
            if "aspect_ratio" in meta and meta["aspect_ratio"]:
                proj.aspect_ratio = str(meta["aspect_ratio"])
            if "status" in meta and meta["status"]:
                proj.status = str(meta["status"])
            if "stage" in meta:
                proj.stage = str(meta.get("stage") or "")[:255]
            if "progress" in meta and meta["progress"] is not None:
                proj.progress = int(meta["progress"])
            if "error" in meta:
                proj.error_message = str(meta["error"]) if meta["error"] else None
            if isinstance(meta.get("report"), dict):
                proj.report_json = json.dumps(meta["report"])
    except Exception:
        pass


def sync_prepared_media_to_db_and_storage(
    *,
    job_id: str,
    user_id: str,
    summaries: List[Dict[str, Any]],
) -> None:
    """Uploads 540p user-scoped proxy clips to StorageAdapter & saves peaks/scenes cleanly in DB."""
    storage = get_storage_adapter()
    with db_session() as db:
        assets = list(
            db.scalars(
                select(MediaAssetRecord)
                .where(MediaAssetRecord.project_id == job_id, MediaAssetRecord.user_id == user_id)
                .order_by(MediaAssetRecord.clip_index)
            ).all()
        )
        by_idx = {a.clip_index: a for a in assets}
        for s in summaries:
            idx = int(s.get("clip_index", 0))
            sha = str(s.get("sha256") or "")
            proxy_p = Path(str(s.get("proxy_path") or ""))
            proxy_key = f"users/{user_id}/media/{sha}/proxy_540p.mp4" if sha else ""
            if proxy_key and proxy_p.exists() and not storage.exists(proxy_key):
                try:
                    storage.put_file(proxy_key, proxy_p, content_type="video/mp4")
                except Exception:
                    pass

            rec = by_idx.get(idx)
            if rec:
                rec.sha256 = sha
                rec.duration_sec = float(s.get("duration") or rec.duration_sec or 0.0)
                rec.width = int(s.get("width") or rec.width or 0)
                rec.height = int(s.get("height") or rec.height or 0)
                rec.fps = float(s.get("fps") or rec.fps or 30.0)
                rec.has_audio = bool(s.get("has_audio", rec.has_audio))
                rec.proxy_storage_key = proxy_key or rec.proxy_storage_key
                rec.peaks_json = json.dumps(s.get("peaks") or [])
                rec.scenes_json = json.dumps(s.get("scenes") or [])


def sync_variants_to_db(job_id: str, user_id: str, result: Dict[str, Any]) -> None:
    with db_session() as db:
        proj = db.scalar(select(ProjectRecord).where(ProjectRecord.id == job_id, ProjectRecord.user_id == user_id))
        if not proj:
            return
        proj.variants_json = json.dumps(result)
        variants = result.get("variants") or []
        if not proj.project_edl_json and variants:
            proj.project_edl_json = json.dumps(variants[0])


def sync_export_artifacts_to_storage_and_db(
    *,
    job_id: str,
    user_id: str,
    job_dir: Path,
    edl: ProjectEDL,
    report: Dict[str, Any],
) -> None:
    """Uploads exported MP4/thumbnail/SRT/FCPXML to StorageAdapter, updates DB keys & purges temp FFmpeg chunks."""
    storage = get_storage_adapter()
    prefix = f"users/{user_id}/projects/{job_id}"

    files_map = {
        "output_video_key": (job_dir / "final_edit.mp4", f"{prefix}/final_edit.mp4", "video/mp4"),
        "output_thumbnail_key": (job_dir / "thumbnail.jpg", f"{prefix}/thumbnail.jpg", "image/jpeg"),
        "subtitles_srt_key": (job_dir / "subtitles.srt", f"{prefix}/subtitles.srt", "text/plain"),
        "timeline_xml_key": (job_dir / "timeline.fcpxml", f"{prefix}/timeline.fcpxml", "application/xml"),
    }
    stored_keys: Dict[str, Optional[str]] = {}
    for col, (lp, skey, ctype) in files_map.items():
        if lp.exists():
            try:
                storage.put_file(skey, lp, content_type=ctype)
                stored_keys[col] = skey
            except Exception:
                stored_keys[col] = None
        else:
            stored_keys[col] = None

    with db_session() as db:
        proj = db.scalar(select(ProjectRecord).where(ProjectRecord.id == job_id, ProjectRecord.user_id == user_id))
        if proj:
            proj.project_edl_json = edl.model_dump_json(indent=2)
            proj.report_json = json.dumps(report)
            proj.output_video_key = stored_keys.get("output_video_key")
            proj.output_thumbnail_key = stored_keys.get("output_thumbnail_key")
            proj.subtitles_srt_key = stored_keys.get("subtitles_srt_key")
            proj.timeline_xml_key = stored_keys.get("timeline_xml_key")

    purge_job_temp_chunks(job_dir)


def serialize_project_summary(proj: ProjectRecord) -> Dict[str, Any]:
    ver = int(proj.updated_at.timestamp()) if proj.updated_at else int(time.time())
    has_video = bool(proj.output_video_key or (JOBS_DIR / proj.id / "final_edit.mp4").exists())
    has_thumb = bool(proj.output_thumbnail_key or (JOBS_DIR / proj.id / "thumbnail.jpg").exists())
    report_obj = None
    if proj.report_json:
        try:
            report_obj = json.loads(proj.report_json)
        except Exception:
            report_obj = None

    return {
        "job_id": proj.id,
        "project_id": proj.id,
        "user_id": proj.user_id,
        "title": proj.title,
        "style_key": proj.style_key,
        "aspect_ratio": proj.aspect_ratio,
        "status": proj.status,
        "stage": proj.stage,
        "progress": proj.progress,
        "created_at": proj.created_at.timestamp() if proj.created_at else 0.0,
        "expires_at": proj.expires_at.isoformat() if proj.expires_at else None,
        "report": report_obj,
        "timings": (report_obj.get("timings") if isinstance(report_obj, dict) else None),
        "thumbnail_url": f"/api/jobs/{proj.id}/thumbnail?v={ver}" if has_thumb else None,
        "video_url": f"/api/jobs/{proj.id}/video?v={ver}" if has_video else None,
        "download_url": f"/api/jobs/{proj.id}/video?download=1" if has_video else None,
    }


def ensure_local_raw_clips(job_id: str, user_id: str, clip_records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Hydrates missing local raw source clips from StorageAdapter into job scratch directory."""
    storage = get_storage_adapter()
    uploads_dir = JOBS_DIR / job_id / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    with db_session() as db:
        assets = {
            a.clip_index: a
            for a in db.scalars(
                select(MediaAssetRecord).where(MediaAssetRecord.project_id == job_id, MediaAssetRecord.user_id == user_id)
            ).all()
        }

    out: List[Dict[str, Any]] = []
    for idx, rec in enumerate(clip_records):
        local_p = Path(str(rec.get("path") or "")) if rec.get("path") else None
        if not local_p or not local_p.exists():
            ast = assets.get(int(rec.get("clip_index", idx)))
            if ast and ast.raw_storage_key and storage.exists(ast.raw_storage_key):
                dl_p = uploads_dir / f"{idx:02d}_{Path(ast.filename).name}"
                storage.download_file(ast.raw_storage_key, dl_p)
                rec["path"] = str(dl_p)
        out.append(rec)
    return out

