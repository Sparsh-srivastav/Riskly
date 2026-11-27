import pathlib
import sys

BACKEND_ROOT = str(pathlib.Path(__file__).resolve().parents[1])
if BACKEND_ROOT not in sys.path:
    sys.path.insert(0, BACKEND_ROOT)
