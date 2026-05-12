#!/usr/bin/env python3
from pathlib import Path
print(Path("skills/_journal.md").read_text() if Path("skills/_journal.md").exists() else "No skill journal yet.")
