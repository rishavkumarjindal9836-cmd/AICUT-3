@echo off
cd /d "%~dp0"
echo Starting AiCUT Studio...
echo Open http://127.0.0.1:8000 in your browser if it does not open automatically.
start "" http://127.0.0.1:8000
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
pause
