# Archive inventory: legacy autonomous writing runtime

Issue #178 archives the historical `book-factory` runtime under
`archive/legacy-writing-agent/`. Git history remains the source of truth for the
original locations.

| Area | Archived path | Role | Current disposition |
| --- | --- | --- | --- |
| Rust runner | `archive/legacy-writing-agent/src/main.rs`, `rust/Cargo.toml`, `rust/Cargo.lock`, `rust/build.rs` | Autonomous `evolve` and `skill-evolve` CLI | Archived; no active workflow loads it |
| Agent identity/state | `archive/legacy-writing-agent/agent/IDENTITY.md`, `PERSONALITY.md`, `memory/`, `journals/`, `state/` | Historical runtime context and counters | Archived; no active review dependency |
| Autonomous skills | `archive/legacy-writing-agent/agent/skills/` | Planning, drafting, research, evolution and historical helpers | Archived; future product resources belong under `.pi/` |
| Evolution scripts | `archive/legacy-writing-agent/scripts/agent_context.sh`, `evolve.sh`, `extract_trajectory.py`, `lint_evolve_heredocs.py`, `skill_evolve.sh`, `skill_evolve_report.py` | Runtime orchestration and mutation loop | Archived and not executable from active commands |
| Disabled workflows | `archive/legacy-writing-agent/.github/workflows/*.yml.disabled` | Historical CI/evolution automation | Archived; intentionally not re-enabled |

The active review skills remain at `agent/skills/editorial-review/`,
`evidence-review/`, `review-workflow/`, `voice-revision/`, and `web-research/`.
T10 may introduce product-owned `.pi/` resources without copying the old daemon
or autonomous-writing runtime.
