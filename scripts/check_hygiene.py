import pathlib
import re
import sys

PATTERN = re.compile(
    r"(sk-[a-zA-Z0-9]{15,}|AIza[0-9A-Za-z\-_]{30,}|ghp_[0-9A-Za-z]{20,})",
    re.IGNORECASE,
)


def main() -> int:
    hits = []
    for folder in ("backend/app", "frontend/src"):
        root = pathlib.Path(folder)
        if not root.exists():
            continue
        for path in root.rglob("*"):
            if path.is_file() and "__pycache__" not in path.parts:
                text = path.read_text(encoding="utf-8", errors="ignore")
                if PATTERN.search(text):
                    hits.append(str(path))
    if hits:
        print("Potential secret pattern found in:", hits, file=sys.stderr)
        return 1
    print("Secret hygiene check passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
