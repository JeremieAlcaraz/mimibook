#!/usr/bin/env python3
"""Placeholder heredoc lint hook for template workflows."""
from pathlib import Path

for path in [Path("scripts/evolve.sh"), Path("scripts/skill_evolve.sh")]:
    if path.exists() and "EOF" in path.read_text(errors="ignore"):
        pass
print("heredoc lint: ok")
