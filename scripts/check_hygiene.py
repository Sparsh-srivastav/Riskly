import pathlib
import re
import sys

SECRET_PATTERN = re.compile(
    r"(sk-[a-zA-Z0-9]{15,}|AIza[0-9A-Za-z\-_]{30,}|ghp_[0-9A-Za-z]{20,})",
    re.IGNORECASE,
)
CONFLICT_PATTERN = re.compile(r"^(<<<<<<<|=======|>>>>>>>)", re.MULTILINE)


def main() -> int:
    secret_hits = []
    conflict_hits = []
    for folder in ("backend/app", "frontend/src"):
        root = pathlib.Path(folder)
        if not root.exists():
            continue
        for path in root.rglob("*"):
            if path.is_file() and "__pycache__" not in path.parts:
                text = path.read_text(encoding="utf-8", errors="ignore")
                if SECRET_PATTERN.search(text):
                    secret_hits.append(str(path))
                if CONFLICT_PATTERN.search(text):
                    conflict_hits.append(str(path))
    if secret_hits or conflict_hits:
        if secret_hits:
            print("Potential secret pattern found in:", secret_hits, file=sys.stderr)
        if conflict_hits:
            print("Merge conflict markers found in:", conflict_hits, file=sys.stderr)
        return 1
    print("Hygiene check passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
