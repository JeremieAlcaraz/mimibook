# Project-owned Pi resources

This directory contains versioned resources for book workflows only:

- `skills/` — explicit book-root/book-id operating contract and active review skills;
- `extensions/` — non-mutating context command and path guard;
- `tests/` — real Pi `ResourceLoader` and cross-book isolation checks.

Credentials, sessions, caches, and runtime state belong in the ignored `.pi/`
subpaths documented in the repository `.gitignore`. The archived autonomous
writing runtime is not loaded from here.
