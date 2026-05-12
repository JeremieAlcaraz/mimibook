#!/usr/bin/env python3
"""Minimal issue formatter placeholder."""
import json, sys
try:
    issues = json.load(sys.stdin)
except Exception:
    issues = []
if not issues:
    print("No community issues today.")
else:
    for issue in issues:
        print(f"- #{issue.get('number', '?')}: {issue.get('title', 'Untitled')}")
