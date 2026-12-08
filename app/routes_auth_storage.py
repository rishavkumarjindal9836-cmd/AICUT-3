from __future__ import annotations

import re
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse, RedirectResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.project_store import (
    JOBS_DIR,
    create_project_record,
    register_media_asset,
    require_user_project,
    serialize_project_summary,
)
from engine.auth import (
    _extract_token_from_request,
    build_google_authorize_url,
    clear_auth_cookie,
    create_local_user,
    exchange_google_oauth_code,
    get_current_user,
    get_optional_user,
    issue_media_token,
    issue_user_session,
    revoke_request_session,
    serialize_user,
    set_auth_cookie,
    verify_password,
)
from engine.cleanup import run_cleanup_once
from engine.config import (
    PLAN_TIERS,
    get_api_base_url,
    get_frontend_origin,
    get_google_oauth_config,
    get_storage_settings,
    get_tier_quota,
)
from engine.database import ProjectRecord, User, get_db
from engine.storage import LocalDiskStorage, get_storage_adapter, validate_upload_precheck

router = APIRouter()


def _safe_filename(name: str, fallback: str = "clip.mp4") -> str:
    clean = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(name or fallback).name).strip("._")
    return clean or fallback


@router.get("/api/config")
async def get_public_runtime_config() -> Dict[str, Any]:
    """Exposes VITE_API_BASE_URL, object storage mode, and plan limits to frontend clients."""
    g_cfg = get_google_oauth_config()
    st_cfg = get_storage_settings()
    return {
        "api_base_url": get_api_base_url(),
        "storage_backend": st_cfg["backend"],
        "google_oauth_enabled": bool(g_cfg["client_id"] and g_cfg["client_secret"]),
        "tiers": {
            k: {
                "label": v.label,
                "retention_hours": v.retention_hours,
                "max_file_bytes": v.max_file_bytes,
                "max_duration_sec": v.max_duration_sec,
            }
            for k, v in PLAN_TIERS.items()
        },
    }


@router.post("/api/auth/signup")
async def auth_signup(payload: Dict[str, Any], response: Response, db: Session = Depends(get_db)) -> Dict[str, Any]:
    email = str(payload.get("email") or "").strip().lower()
    password = str(payload.get("password") or "")
    full_name = str(payload.get("full_name") or "").strip()
    user = create_local_user(db, email=email, password=password, full_name=full_name, plan_tier="free")
    token, exp = issue_user_session(db, user)
    media_token = issue_media_token(user, token)
    set_auth_cookie(response, token, exp)
    return {
        "user": serialize_user(user),
        "access_token": token,
        "media_token": media_token,
        "token_type": "bearer",
    }


@router.post("/api/auth/login")
async def auth_login(payload: Dict[str, Any], response: Response, db: Session = Depends(get_db)) -> Dict[str, Any]:
    email = str(payload.get("email") or "").strip().lower()
    password = str(payload.get("password") or "")
    user = db.scalar(select(User).where(User.email == email, User.is_active.is_(True)))
    if not user or not verify_password(password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    token, exp = issue_user_session(db, user)
    media_token = issue_media_token(user, token)
    set_auth_cookie(response, token, exp)
    return {
        "user": serialize_user(user),
        "access_token": token,
        "media_token": media_token,
        "token_type": "bearer",
    }


@router.post("/api/auth/logout")
async def auth_logout(request: Request, response: Response, db: Session = Depends(get_db)) -> Dict[str, Any]:
    revoke_request_session(db, request)
    clear_auth_cookie(response)
    return {"logged_out": True}


@router.get("/api/auth/me")
async def auth_me(current_user: User = Depends(get_current_user)) -> Dict[str, Any]:
    return {"user": serialize_user(current_user)}


@router.get("/api/auth/session")
async def auth_session(request: Request, user: Optional[User] = Depends(get_optional_user)) -> Dict[str, Any]:
    media_token = ""
    if user:
        tok = _extract_token_from_request(request)
        if tok:
            media_token = issue_media_token(user, tok)
    return {
        "authenticated": bool(user),
        "user": serialize_user(user) if user else None,
        "media_token": media_token,
    }


@router.get("/api/auth/google")
async def auth_google_start(next: str = "/studio"):
    url = build_google_authorize_url(next_path=next)
    return RedirectResponse(url=url, status_code=302)


@router.get("/api/auth/google/callback")
async def auth_google_callback(request: Request, code: str = "", state: str = "", db: Session = Depends(get_db)):
    if not code or not state:
        raise HTTPException(status_code=400, detail="Missing OAuth code or state.")
    user, next_path = exchange_google_oauth_code(db, code=code, state=state)
    token, exp = issue_user_session(db, user)
    media_token = issue_media_token(user, token)
    safe_next = next_path if (next_path and next_path.startswith("/") and not next_path.startswith("//")) else "/studio"
    frontend_origin = get_frontend_origin()
    request_origin = f"{request.url.scheme}://{request.headers.get('host', '')}".rstrip("/")
    if frontend_origin and frontend_origin != request_origin:
        redirect_url = f"{frontend_origin}/login#oauth_token={quote(token)}&media_token={quote(media_token)}&next={quote(safe_next)}"
    else:
        redirect_url = safe_next
    resp = RedirectResponse(url=redirect_url, status_code=302)
    set_auth_cookie(resp, token, exp)
    return resp


@router.get("/api/projects")
async def list_user_projects(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Lists only projects belonging to the authenticated user."""
    rows = list(
        db.scalars(
            select(ProjectRecord)
            .where(ProjectRecord.user_id == current_user.id)
            .order_by(ProjectRecord.created_at.desc())
            .limit(50)
        ).all()
    )
    return {
        "user": serialize_user(current_user),
        "projects": [serialize_project_summary(r) for r in rows],
    }


@router.post("/api/storage/presign-upload")
async def create_presigned_uploads(
    payload: Dict[str, Any],
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """
    Validates video MIME types & tier size quotas upfront and issues presigned PUT URLs
    so large video files upload directly to S3/R2 (or signed local storage in dev).
    """
    clips_req = payload.get("clips")
    if not isinstance(clips_req, list) or not clips_req:
        raise HTTPException(status_code=400, detail="Provide at least one clip descriptor for upload.")

    quota = get_tier_quota(current_user.plan_tier)
    project_id = f"proj_{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    storage = get_storage_adapter()

    first_name = str(clips_req[0].get("filename") or "clip.mp4")
    stem = Path(first_name).stem.replace("_", " ").strip()
    title = str(payload.get("title") or "").strip() or (f"{stem[:42]} Edit" if stem else "New Studio Project")
    aspect_ratio = str(payload.get("aspect_ratio") or "9:16")
    style_key = str(payload.get("style_key") or "auto")

    validated_entries: List[Dict[str, Any]] = []
    for idx, c in enumerate(clips_req):
        if not isinstance(c, dict):
            raise HTTPException(status_code=422, detail=f"Invalid clip metadata at index {idx}.")
        raw_name = str(c.get("filename") or f"clip_{idx}.mp4")
        safe_name = _safe_filename(raw_name, f"clip_{idx}.mp4")
        mime_type = str(c.get("mime_type") or c.get("content_type") or "")
        file_size = int(c.get("file_size_bytes") or c.get("size") or 0)
        norm_mime = validate_upload_precheck(
            filename=raw_name,
            mime_type=mime_type,
            file_size_bytes=file_size,
            quota=quota,
        )
        skey = f"users/{current_user.id}/projects/{project_id}/raw/{idx:02d}_{safe_name}"
        put_url = storage.generate_presigned_put(
            key=skey,
            content_type=norm_mime,
            max_bytes=quota.max_file_bytes,
            expires_in=900,
        )
        validated_entries.append(
            {
                "clip_index": idx,
                "filename": raw_name,
                "safe_name": safe_name,
                "mime_type": norm_mime,
                "file_size_bytes": file_size,
                "storage_key": skey,
                "put_url": put_url,
                "method": "PUT",
                "headers": {"Content-Type": norm_mime},
            }
        )

    create_project_record(
        db,
        user=current_user,
        project_id=project_id,
        title=title,
        style_key=style_key,
        aspect_ratio=aspect_ratio,
        status="awaiting_upload",
        stage="Awaiting direct object storage upload...",
        progress=5,
    )
    for item in validated_entries:
        register_media_asset(
            db,
            user=current_user,
            project_id=project_id,
            clip_index=item["clip_index"],
            filename=item["filename"],
            mime_type=item["mime_type"],
            raw_storage_key=item["storage_key"],
            file_size_bytes=item["file_size_bytes"],
        )

    return {
        "project_id": project_id,
        "job_id": project_id,
        "storage_backend": storage.backend_name,
        "retention_hours": current_user.retention_hours,
        "uploads": validated_entries,
    }


@router.put("/api/storage/presigned-put/{token}")
async def dev_presigned_put_upload(token: str, request: Request) -> Dict[str, Any]:
    """Dev local-storage target for presigned direct PUT uploads."""
    storage = get_storage_adapter()
    if not isinstance(storage, LocalDiskStorage):
        raise HTTPException(status_code=400, detail="Local presigned PUT disabled when STORAGE_BACKEND=s3.")
    meta = storage.verify_presigned_token(token, expected_op="put")
    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="Empty upload body.")
    max_bytes = int(meta.get("max") or 0)
    if max_bytes > 0 and len(body) > max_bytes:
        raise HTTPException(status_code=413, detail="Uploaded payload exceeds tier max file size.")
    storage.write_bytes(str(meta["key"]), body)
    return {"uploaded": True, "key": meta["key"], "bytes": len(body)}


@router.get("/api/storage/presigned-get/{token}")
async def dev_presigned_get_download(token: str):
    """Dev local-storage target for presigned GET downloads."""
    storage = get_storage_adapter()
    if not isinstance(storage, LocalDiskStorage):
        raise HTTPException(status_code=400, detail="Local presigned GET disabled when STORAGE_BACKEND=s3.")
    meta = storage.verify_presigned_token(token, expected_op="get")
    local_p = storage.resolve_path(str(meta["key"]))
    if not local_p.exists():
        raise HTTPException(status_code=404, detail="Object not found.")
    fn = str(meta.get("fn") or local_p.name)
    return FileResponse(str(local_p), filename=fn)


@router.get("/api/projects/{project_id}/presign-download")
async def presign_project_export_download(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    proj = require_user_project(project_id, current_user, db)
    if not proj.output_video_key:
        raise HTTPException(status_code=404, detail="Exported video is not ready yet.")
    storage = get_storage_adapter()
    safe_name = _safe_filename(proj.title, "AiCUT_edit") + ".mp4"
    url = storage.generate_presigned_get(proj.output_video_key, expires_in=900, filename=safe_name)
    return {"download_url": url, "storage_backend": storage.backend_name}


@router.post("/api/cleanup/run")
async def trigger_cleanup_cycle(current_user: User = Depends(get_current_user)) -> Dict[str, Any]:
    """Runs retention & temporary chunk cleanup (authenticated maintenance hook)."""
    stats = run_cleanup_once(jobs_dir=JOBS_DIR)
    return {"ok": True, **stats}
