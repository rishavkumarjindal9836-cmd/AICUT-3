from __future__ import annotations

import argparse
import shutil
import subprocess
from pathlib import Path
from typing import Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_FONT = REPO_ROOT / "assets" / "fonts" / "Montserrat[wght].ttf"


def _escape_drawtext_path(path: Path) -> str:
    return path.resolve().as_posix().replace(":", r"\:")


def _run_ffmpeg(cmd: list[str], cwd: Path | None = None) -> None:
    proc = subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if proc.returncode != 0:
        tail = "\n".join((proc.stderr or "").splitlines()[-20:])
        raise RuntimeError(f"FFmpeg media generation failed:\n{tail}")


def generate_sample_talk_mp4(out_path: str | Path) -> Path:
    """
    Generates a deterministic 8.0-second 1280x720 30fps test video (`sample_talk.mp4`) featuring:
      - Two spoken audio bursts via FFmpeg `flite` TTS separated by ~2.5s of dead digital silence.
      - Distinct visual scene cut right at t=4.0s (`testsrc2` palette shifting sharply to `mandelbrot` motion).
      - Burned-in frame counter & PTS timecode overlay (`drawtext`) for frame-accurate sync assertions.
    """
    out = Path(out_path).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp_dir = out.parent / f"_gen_{out.stem}"
    tmp_dir.mkdir(parents=True, exist_ok=True)

    burst1 = tmp_dir / "burst1.wav"
    burst2 = tmp_dir / "burst2.wav"
    audio_mix = tmp_dir / "talk_8s.wav"

    try:
        # Burst 1 (~0.25s..2.50s) and Burst 2 (~5.15s..7.65s) leave ~2.6s of pure dead silence in between
        _run_ffmpeg([
            "ffmpeg", "-y", "-f", "lavfi",
            "-i", "flite=text='Stop scrolling right now and listen closely.':v=kal",
            "-ar", "48000", "-ac", "2", str(burst1),
        ])
        _run_ffmpeg([
            "ffmpeg", "-y", "-f", "lavfi",
            "-i", "flite=text='AiCUT trims dead silence cleanly and renders studio audio.':v=kal",
            "-ar", "48000", "-ac", "2", str(burst2),
        ])

        # Build exact 8.00s stereo track: Burst 1 @ 250ms, 2.5s silence gap, Burst 2 @ 5150ms
        _run_ffmpeg([
            "ffmpeg", "-y",
            "-f", "lavfi", "-t", "8.0", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
            "-i", str(burst1),
            "-i", str(burst2),
            "-filter_complex",
            "[1:a]atrim=0:2.25,volume=2.4,adelay=250|250[b1];"
            "[2:a]atrim=0:2.45,volume=2.4,adelay=5150|5150[b2];"
            "[0:a][b1][b2]amix=inputs=3:duration=first:normalize=0,atrim=0:8.0[aout]",
            "-map", "[aout]", "-acodec", "pcm_s16le", "-ar", "48000", "-ac", "2", str(audio_mix),
        ])

        font_opt = f"fontfile='{_escape_drawtext_path(DEFAULT_FONT)}':" if DEFAULT_FONT.exists() else ""
        # Distinct Scene A (0..4.0s solid dark indigo bars + subject box) -> Scene B (4.0..8.0s bright animated fractal + coral subject block)
        vf = (
            "[0:v]scale=1280:720,fps=30,format=yuv420p,"
            "drawbox=x=240:y=160:w=300:h=400:color=0x7C6CFF@0.85:t=fill[v0];"
            "[1:v]scale=1280:720,fps=30,format=yuv420p,"
            "drawbox=x=720:y=160:w=320:h=400:color=0xFF6B6B@0.88:t=fill[v1];"
            "[v0][v1]concat=n=2:v=1:a=0,"
            f"drawtext={font_opt}text='FRAME %{{eif\\:n\\:d\\:04}} | %{{pts\\:hms}}':"
            "x=w-tw-28:y=28:fontsize=28:fontcolor=white:box=1:boxcolor=0x08090F@0.82:boxborderw=10[vout]"
        )

        _run_ffmpeg([
            "ffmpeg", "-y",
            "-f", "lavfi", "-t", "4.0", "-i", "color=c=#14182E:size=1280x720:rate=30",
            "-f", "lavfi", "-t", "4.0", "-i", "mandelbrot=size=1280x720:rate=30:maxiter=36",
            "-i", str(audio_mix),
            "-filter_complex", vf,
            "-map", "[vout]", "-map", "2:a:0",
            "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-t", "8.0", "-movflags", "+faststart", str(out),
        ])
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)

    if not out.exists() or out.stat().st_size < 10_000:
        raise RuntimeError(f"Generated sample video invalid: {out}")
    return out


def generate_corrupt_file(out_path: str | Path) -> Path:
    """Writes invalid non-media bytes with an .mp4 extension for negative-path validation."""
    out = Path(out_path).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(b"NOT_A_REAL_MP4_HEADER_CORRUPT_DATA_0000123456789")
    return out


def generate_silent_blank_mp4(out_path: str | Path, duration: float = 2.0) -> Path:
    """Writes a valid MP4 with zero spoken audio (pure digital silence) to test empty-transcript resilience."""
    out = Path(out_path).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    _run_ffmpeg([
        "ffmpeg", "-y",
        "-f", "lavfi", "-t", f"{duration:.2f}", "-i", "color=c=#111524:size=1280x720:rate=30",
        "-f", "lavfi", "-t", f"{duration:.2f}", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-shortest", str(out),
    ])
    return out


def main() -> Tuple[Path, Path]:
    parser = argparse.ArgumentParser(description="Generate deterministic AiCUT test fixtures.")
    parser.add_argument("--out-dir", default=str(Path(__file__).resolve().parent), help="Target directory")
    args = parser.parse_args()
    out_dir = Path(args.out_dir)
    sample = generate_sample_talk_mp4(out_dir / "sample_talk.mp4")
    silent = generate_silent_blank_mp4(out_dir / "sample_silent.mp4")
    print(f"Generated {sample} ({sample.stat().st_size} bytes)")
    print(f"Generated {silent} ({silent.stat().st_size} bytes)")
    return sample, silent


if __name__ == "__main__":
    main()
