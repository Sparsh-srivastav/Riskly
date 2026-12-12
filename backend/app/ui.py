from pathlib import Path
from fastapi import APIRouter
from fastapi.responses import FileResponse

router = APIRouter()

def _index():
    for p in Path(__file__).resolve().parents:
        f = p / "public" / "index.html"
        if f.exists():
            return f
    raise FileNotFoundError("public/index.html not found")

@router.get("/", include_in_schema=False)
def riskly_ui():
    return FileResponse(_index())
