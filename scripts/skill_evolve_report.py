#!/usr/bin/env python3
from pathlib import Path
print(Path("agent/skills/_journal.md").read_text() if Path("agent/skills/_journal.md").exists() else "No skill journal yet.")
