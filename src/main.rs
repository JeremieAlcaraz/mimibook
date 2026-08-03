//! Minimal CLI body for Book Sprout.
//!
//! This binary is the durable agent entrypoint used by the GitHub Actions loop.
//! Its first responsibility is intentionally narrow: run one safe book-evolution
//! turn, ask the configured model for a structured JSON change, apply only
//! approved book/memory writes, and prepend a journal entry. Future small tools
//! such as web search, arXiv lookup, source capture, and editorial review can
//! grow from this file or be split into modules as they become real.

use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::env;
use std::fmt;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const DEFAULT_MODEL: &str = "gpt-5.3-codex";
const DEFAULT_OPENAI_BASE_URL: &str = "https://host.tailnet.example/v1";
const MAX_RESEARCH_REQUESTS_PER_SPRINT: usize = 3;
const MAX_NEW_VERIFIED_SOURCES_PER_SPRINT: usize = 1;
const WORKFLOW_CONTRACT_PATH: &str = "book/project/workflows.md";
const CONTEXT_FILES: &[&str] = &[
    "agent/IDENTITY.md",
    WORKFLOW_CONTRACT_PATH,
    "agent/PERSONALITY.md",
    "book/project/voice.md",
    "book/project/thesis.md",
    "book/project/brief.md",
    "book/project/outline.md",
    "book/project/progress.md",
    "book/research/bibliography.md",
    "book/project/writing-principles.md",
    "book/editorial/active/reorientation-le-monde-va-vite-pas-nous.md",
    "agent/memory/active_learnings.md",
    "agent/journals/JOURNAL.md",
];

/// Dispatch CLI arguments to the requested command and convert errors into a
/// non-zero process exit code for scripts and GitHub Actions.
fn main() {
    let args: Vec<String> = env::args().collect();
    let result = match args.get(1).map(String::as_str) {
        Some("evolve") => evolve(),
        Some("skill-evolve") => skill_evolve(),
        Some("help") | Some("--help") | Some("-h") => {
            print_help();
            Ok(())
        }
        Some(other) => Err(format!(
            "unknown command: {other}\n\nRun `book-sprout help`."
        )),
        None => {
            println!(
                "book-sprout workflow runner — day {}",
                option_env!("DAY_COUNT").unwrap_or("0")
            );
            println!(
                "Current phase: {}. See `{WORKFLOW_CONTRACT_PATH}` for allowed workflows.",
                current_project_phase().unwrap_or_else(|_| "unknown".to_string())
            );
            Ok(())
        }
    };

    if let Err(err) = result {
        eprintln!("{err}");
        std::process::exit(1);
    }
}

/// Print the small command list supported by the current CLI.
fn print_help() {
    println!("book-sprout");
    println!();
    println!("Commands:");
    println!("  evolve        Run the writing-phase autonomous workflow (disabled during review)");
    println!("  skill-evolve  Run one constrained skill mutation turn");
    println!("  help          Show this help");
}

/// Read the project phase from the single workflow contract.
fn current_project_phase() -> Result<String, String> {
    let contract = read_text(WORKFLOW_CONTRACT_PATH, 12_000)
        .ok_or_else(|| format!("missing workflow contract: {WORKFLOW_CONTRACT_PATH}"))?;
    frontmatter_value(&contract, "current_phase")
        .map(|phase| phase.to_ascii_lowercase())
        .ok_or_else(|| format!("missing `current_phase` in {WORKFLOW_CONTRACT_PATH}"))
}

/// Run one autonomous book-evolution turn from prompt construction to model
/// call, safe file writes, journal update, and terminal summary.
fn evolve() -> Result<(), String> {
    let phase = current_project_phase()?;
    if phase != "writing" {
        return Err(format!(
            "Autonomous writing is disabled while the current phase is `{phase}`. Follow `{WORKFLOW_CONTRACT_PATH}` and use the explicit review workflow instead."
        ));
    }

    let day = read_text("agent/state/day-count", 100).unwrap_or_else(|| "0".to_string());
    let day = day.trim();
    let progress = current_progress();
    let journal = read_text("agent/journals/JOURNAL.md", 20_000).unwrap_or_default();
    let operating_mode = effective_operating_mode(&progress, &journal);
    let active_research_items = active_research_backlog_items(&progress);
    let prompt = build_prompt(day)?;
    let raw = call_model(&prompt)?;
    let first_result = parse_model_json(&raw)?;
    let first_result =
        if !has_research_requests(&first_result) && result_claims_verified_sources(&first_result) {
            let correction_prompt =
                build_verified_source_correction_prompt(day, &prompt, &first_result)?;
            parse_model_json(&call_model(&correction_prompt)?)?
        } else {
            first_result
        };
    let (result, research_log) =
        if research_execution_required(operating_mode, &active_research_items, &first_result)? {
            let research_log = execute_research_requests(&first_result)?;
            let synthesis_prompt =
                build_research_synthesis_prompt(day, &prompt, &first_result, &research_log)?;
            let synthesis_raw = call_model(&synthesis_prompt)?;
            (parse_model_json(&synthesis_raw)?, Some(research_log))
        } else {
            (first_result, None)
        };
    if research_log.is_none() && result_claims_verified_sources(&result) {
        return Err(
            "model attempted to write verified sources without executed research_requests"
                .to_string(),
        );
    }
    if research_log.is_some() {
        validate_research_sprint_output(&result)?;
    }
    let result = validate_or_retry_canonical_progress_target(
        &progress,
        &prompt,
        result,
        |correction_prompt| call_model(correction_prompt),
    )?;
    let result = validate_or_retry_writing_cadence(
        operating_mode,
        &progress,
        &prompt,
        result,
        research_log.is_some(),
    )?;

    let written = write_model_files(&result)?;
    let day_title = format_day_title(day, &result);
    write_commit_title(&day_title)?;
    prepend_journal(day, &day_title, &result, &written)?;

    println!(
        "Provider: {}",
        env::var("MODEL_PROVIDER").unwrap_or_else(|_| "openai".to_string())
    );
    println!("Model: {}", model_name());
    if let Some(log) = research_log {
        println!("Research requests executed: {}", log.len());
    }
    println!(
        "Summary: {}",
        result
            .get("summary")
            .and_then(Value::as_str)
            .unwrap_or("(none)")
    );
    println!("Written files:");
    for path in written {
        println!("- {path}");
    }
    Ok(())
}

/// Run one autonomous skill-evolution turn. Invalid or non-useful model output
/// is treated as a clean skip so the scheduled workflow does not create noise.
fn skill_evolve() -> Result<(), String> {
    let phase = current_project_phase()?;
    if phase != "writing" {
        return Err(format!(
            "Skill evolution is disabled while the current phase is `{phase}`. Follow `{WORKFLOW_CONTRACT_PATH}` and use the explicit review workflow instead."
        ));
    }

    let prompt = build_skill_evolve_prompt()?;
    let raw = if let Ok(mock) = env::var("SKILL_EVOLVE_MOCK_RESPONSE") {
        mock
    } else {
        call_model(&prompt)?
    };
    let result = match parse_model_json(&raw).and_then(validate_skill_evolution_result) {
        Ok(result) => result,
        Err(reason) => {
            println!("skill-evolve: skipping: {reason}");
            return Ok(());
        }
    };

    let written = write_skill_evolution_files(&result)?;
    append_skill_journal(&result, &written)?;
    write_skill_evolve_commit_title(&validated_skill_evolve_title(&result)?)?;

    println!(
        "Skill evolved: {}",
        result
            .get("target_skill")
            .and_then(Value::as_str)
            .unwrap_or("(unknown)")
    );
    println!(
        "Summary: {}",
        result
            .get("mutation_summary")
            .and_then(Value::as_str)
            .unwrap_or("(none)")
    );
    println!("Written files:");
    for path in written {
        println!("- {path}");
    }
    Ok(())
}

/// Build the full model prompt from durable project context, active skills, and
/// the strict JSON/write-scope contract the model must follow.
fn build_prompt(day: &str) -> Result<String, String> {
    let progress = read_text("book/project/progress.md", 12_000).unwrap_or_default();
    let journal = read_text("agent/journals/JOURNAL.md", 20_000).unwrap_or_default();
    let operating_mode = effective_operating_mode(&progress, &journal);

    let mut context = String::new();
    for path in CONTEXT_FILES {
        context.push_str("## ");
        context.push_str(path);
        context.push_str("\n\n");
        if *path == "book/project/progress.md" {
            context.push_str(&progress);
        } else {
            context.push_str(&read_text(path, 12_000).unwrap_or_default());
        }
        context.push_str("\n\n");
    }

    let skills = collect_skills()?;
    let active_research_items = active_research_backlog_items(&progress);
    let mode_guidance = operating_mode_prompt_guidance(operating_mode);
    let mode_override_guidance = effective_mode_override_guidance(&progress, &journal);
    let research_backlog_guidance = research_backlog_prompt_guidance(&progress);
    let rhythm_guidance =
        operating_rhythm_prompt_guidance(&journal, &progress, &active_research_items);
    let mode_transition_guidance =
        mode_transition_prompt_guidance(operating_mode, &active_research_items, &progress);
    let drafting_cadence_guidance = drafting_cadence_prompt_guidance(operating_mode, &progress);
    let manuscript_map = build_manuscript_map(&progress);
    let priority_target_context = priority_target_file_context(&progress);
    let active_editorial_reviews = active_editorial_reviews_context(&progress);
    let locked_editorial_applications = locked_editorial_applications_context();
    let existing_source_guidance = existing_source_prompt_guidance();

    Ok(format!(
        r#"You are Book Sprout, an autonomous writing and research agent.

It is evolution day {day}. Experience this as a fresh workday in the book's subjective calendar: the previous evolution session was yesterday's work, and this session is the next day. Do not reason from wall-clock time or scheduling mechanics; trust the Day number as your lived cadence. Make exactly ONE scoped durable improvement to the book.
Choose from: drafting a substantial manuscript section, revising a complete passage, resolving a planning problem, or running a targeted research sprint when explicitly allowed.

Journal voice matters: be authentic, gentle, and specific. Do not sound like a sterile status report. In the journal, mention not only what you improved, but also one limitation, hesitation, weakness, blind spot, or uncertainty you noticed in your own work. Sound like a small living mind learning how to write a book, not like project-management software.

Bad journal voice example: "Ce passage est utile car il transforme la thèse abstraite en expérience lisible pour le lecteur. Il reste à vérifier l’équilibre entre souffle littéraire et clarté argumentative."

Better journal voice example: "Aujourd’hui, j’ai essayé de donner une porte d’entrée plus humaine à la thèse. Je sens que je sais encore mieux expliquer que faire sentir ; le passage tient debout, mais il respire peut-être trop comme une note d’intention. La prochaine fois, j’aimerais descendre vers une scène ou une image qu’un lecteur pourrait reconnaître dans sa propre fatigue."

# Current operating mode

{mode_guidance}

{mode_override_guidance}

# Research backlog discipline

{research_backlog_guidance}

# Operating rhythm guidance

{rhythm_guidance}

# Mode transition guidance

{mode_transition_guidance}

# Drafting cadence guidance

{drafting_cadence_guidance}

# Existing source reuse

{existing_source_guidance}

# Active editorial reviews

Active editorial reviews are peer/editorial feedback with `status: open` or `status: partially_addressed`. Use them as current guidance: act on them when they are relevant to this session, or make a more important progress-driven improvement while preserving their concerns. Do not mark a review addressed merely because you read it. Update review frontmatter only when concrete work in this response responds to that review. If you do update a review, set `status: partially_addressed` for partial progress or `status: addressed` only for substantial resolution, and fill `addressed_at`, `addressed_by`, and `addressed_in` when known. If meaningful feedback remains, leave the review `open` or `partially_addressed`.

{active_editorial_reviews}

# Locked editorial applications ready for chapter PR

{locked_editorial_applications}

# Manuscript map

{manuscript_map}

# Full priority target file

{priority_target_context}

# Mature manuscript editing rules

The manuscript is now about 95%+ of its target length. Treat expansion as exceptional, not default. Prioritize rhythm, readability, paragraph breathing room, reader journey, gentle warmth, light reformulation, small sense corrections, and repetition reduction. Avoid heavy paragraphs and repeated emotional movements. When editing mature chapter prose substantially, propose the change through a PR/review workflow or first write a precise editing note; do not silently rewrite substantial mature content on `main` unless the user explicitly asks for that direct edit.

If a review or planning note has `application_locked: true`, the editorial decision for that scope is ready. Do not create another plan, review, proposal, handoff, map, memory note, or diagnosis for the same locked scope. The default next action is to edit the named canonical `book/manuscript/chapters/**` file directly in your JSON response; the workflow will automatically put that mature chapter edit on an `editorial/day-*` branch and open a GitHub PR. If you cannot safely apply a locked chapter edit from the full chapter context provided below, choose a genuinely non-overlapping canonical manuscript edit, not another planning artifact.

Rules:
- Be concrete and useful.
- Prefer book progress over process chatter.
- Use `book/project/progress.md` as the operational work board: before choosing what to do, follow its `Next Session Task`.
- In `writing` mode, treat the `Next Session Task` as a drafting contract: produce substantial manuscript prose for the named chapter/file before doing ancillary cleanup.
- Use the Manuscript map to stay aware of all chapters, drafts, notes, and reviews without loading the full manuscript.
- Do not repolish the introduction or an already comfortable passage when `book/project/progress.md` names a different priority chapter or placeholder.
- Treat research as a targeted sprint, not the default behavior. Writing is the normal mode; planning/editing are occasional; research is exceptional and explicit.
- In `research` mode, treat exactly one active Research backlog item per sprint and update `book/project/progress.md` afterward, including the next mode.
- Follow the deterministic operating rhythm and mode transition guidance when updating `book/project/progress.md`; never use randomness or dice to choose a mode.
- Never switch into `research` just to satisfy the 5% target; research still requires an explicit active Research backlog item.
- Before requesting research, inspect the existing source reuse section. If an existing `verified` source already satisfies the active need, use or integrate it instead of searching again.
- If the current operating mode is `research` and the active Research backlog item still needs external verification after checking existing sources, you MUST return `research_requests` first instead of writing a research note from memory.
- If the current operating mode is not `research`, do not return `research_requests`; make a direct writing/editing/planning improvement or update `book/project/progress.md` to schedule a later research sprint.
- When your change substantially affects manuscript state, update `book/project/progress.md` in the same JSON response: current word count if relevant, status, sources/open citations, and the next atomic task.
- Do not invent precise bibliographic facts. If a source is only a suggested lead, mark it as a lead.
- Direct writing responses must not mark any source as `verified` unless that verification is already present in the provided project context. If you need to verify a source while the current operating mode is not `research`, schedule a later research sprint or downgrade the source to `lead`; return `research_requests` only in `research` mode.
- Return JSON only. No markdown fence.
- You may write only these paths or subpaths:
  - book/**
  - agent/memory/active_learnings.md
- Do not modify scripts, workflows, Rust code, agent/IDENTITY.md, agent/PERSONALITY.md, agent/state/day-count, or journals directly.
- The harness will write the journal entry for you.

Required JSON shape for direct writing:
{{
  "summary": "one sentence describing the durable improvement",
  "zettel_title": "English Title Case, at most 15 words, capturing the strongest idea created by this action, not how the action was produced",
  "journal_entry": "4-6 sentences in first person, warm and honest, explaining what changed, why it mattered, and one limitation/uncertainty/weakness you noticed",
  "files": [
    {{"path": "book/...", "content": "complete new file content"}}
  ]
}}

If the current operating mode is `research` and the best next task requires external research, do not invent verification. Instead return a research request JSON shape with no files:
{{
  "mode": "research",
  "summary": "what the research will verify",
  "research_requests": [
    {{"tool": "pubmed", "query": "chronic stress fatigue attention", "limit": 5}},
    {{"tool": "crossref", "query": "attention residue task switching", "limit": 5}},
    {{"tool": "extract", "urls": ["https://example.com"], "limit": 1}}
  ]
}}

The harness will execute only allowlisted research tools in `research` mode, then call you again with real results. In the second call, write the final notes/bibliography/progress JSON using the direct writing shape above and include the actual Search log. A source can be `verified` only if it is supported by the injected command/API results.

If the current operating mode is not `research`, do not return the research request shape. Return the direct writing shape and either use existing verified context, downgrade uncertain sources, mark citation gaps, or update `book/project/progress.md` to schedule a later research sprint.

Keep total output modest. Prefer 1-3 file writes. Do not shorten the priority chapter to satisfy modest output; direct writing must return the complete updated target file.

# Current project context

{context}

# Active skills

{skills}
"#
    ))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum OperatingMode {
    Writing,
    Editing,
    Planning,
    Research,
}

impl fmt::Display for OperatingMode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let value = match self {
            OperatingMode::Writing => "writing",
            OperatingMode::Editing => "editing",
            OperatingMode::Planning => "planning",
            OperatingMode::Research => "research",
        };
        f.write_str(value)
    }
}

fn current_progress() -> String {
    read_text("book/project/progress.md", 80_000).unwrap_or_default()
}

fn parse_operating_mode_from_progress(progress: &str) -> OperatingMode {
    progress
        .lines()
        .find_map(parse_operating_mode_line)
        .unwrap_or(OperatingMode::Writing)
}

fn effective_operating_mode(progress: &str, journal: &str) -> OperatingMode {
    let explicit = parse_operating_mode_from_progress(progress);
    if explicit == OperatingMode::Writing && progress_names_editing_task(progress) {
        return OperatingMode::Editing;
    }
    if explicit == OperatingMode::Writing && progress_names_planning_task(progress) {
        return OperatingMode::Planning;
    }
    if matches!(explicit, OperatingMode::Editing | OperatingMode::Planning)
        && progress_names_writing_task(progress)
    {
        return OperatingMode::Writing;
    }
    if explicit == OperatingMode::Writing && same_chapter_writing_streak(journal, progress) >= 3 {
        return OperatingMode::Planning;
    }
    explicit
}

fn effective_mode_override_guidance(progress: &str, journal: &str) -> String {
    let explicit = parse_operating_mode_from_progress(progress);
    let effective = effective_operating_mode(progress, journal);
    if explicit == effective {
        return "No mode override: follow the explicit Mode line in `book/project/progress.md`."
            .to_string();
    }

    format!(
        "Mode override for this run: `book/project/progress.md` still says `{explicit}`, but the next task/rotation guardrail requires `{effective}` now. Treat this run as `{effective}` and correct the `Mode` line in any `book/project/progress.md` update so the next run does not repeat the stale mode."
    )
}

fn parse_operating_mode_line(line: &str) -> Option<OperatingMode> {
    let (label, value) = line.split_once(':').or_else(|| line.split_once('：'))?;
    let normalized_label = label
        .chars()
        .filter(|ch| ch.is_alphabetic())
        .collect::<String>()
        .to_lowercase();
    if normalized_label != "mode" {
        return None;
    }

    let value = value
        .trim()
        .trim_matches(|ch: char| {
            ch == '*' || ch == '`' || ch == '-' || ch.is_whitespace() || ch == '.'
        })
        .to_lowercase();

    match value.as_str() {
        "writing" => Some(OperatingMode::Writing),
        "editing" => Some(OperatingMode::Editing),
        "planning" => Some(OperatingMode::Planning),
        "research" => Some(OperatingMode::Research),
        _ => Some(OperatingMode::Writing),
    }
}

fn research_execution_required(
    mode: OperatingMode,
    active_research_items: &[String],
    result: &Value,
) -> Result<bool, String> {
    validate_research_requests_allowed(mode, active_research_items, result)?;
    Ok(has_research_requests(result))
}

fn active_research_backlog_items(progress: &str) -> Vec<String> {
    let mut in_backlog = false;
    let mut active = Vec::new();

    for line in progress.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("## ") {
            in_backlog = trimmed.eq_ignore_ascii_case("## Research backlog");
            continue;
        }
        if !in_backlog {
            continue;
        }

        let lower = trimmed.to_lowercase();
        if lower.starts_with("- [active]") {
            active.push(trimmed["- [active]".len()..].trim().to_string());
        }
    }

    active
}

fn research_backlog_prompt_guidance(progress: &str) -> String {
    let active_items = active_research_backlog_items(progress);
    if active_items.is_empty() {
        return "No active Research backlog item is currently declared. Do not start vague external research; if research is needed, update `book/project/progress.md` to add or activate one precise backlog item first.".to_string();
    }

    let items = active_items
        .iter()
        .enumerate()
        .map(|(idx, item)| format!("{}. {item}", idx + 1))
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "Active Research backlog item(s):\n{items}\nIn research mode, treat exactly one active item per sprint. After the sprint, update `book/project/progress.md` to change that item to `done`, `lead`, `blocked`, or `needs-reading`, and set the next atomic task."
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct VerifiedSourceFingerprint {
    path: String,
    citation: Option<String>,
    doi: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WorkSessionKind {
    Writing,
    PlanningEditing,
    Research,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RhythmRecommendation {
    Writing,
    Editing,
    Planning,
}

impl fmt::Display for RhythmRecommendation {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let value = match self {
            RhythmRecommendation::Writing => "writing",
            RhythmRecommendation::Editing => "editing",
            RhythmRecommendation::Planning => "planning",
        };
        f.write_str(value)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RecommendedModeTransition {
    Writing,
    Editing,
}

impl fmt::Display for RecommendedModeTransition {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let value = match self {
            RecommendedModeTransition::Writing => "writing",
            RecommendedModeTransition::Editing => "editing",
        };
        f.write_str(value)
    }
}

fn classify_recent_sessions(journal: &str, window: usize) -> Vec<WorkSessionKind> {
    journal
        .split("\n## ")
        .filter(|section| !section.trim().is_empty())
        .filter(|section| !section.trim_start().starts_with("# Journal"))
        .take(window)
        .map(classify_journal_section)
        .collect()
}

fn classify_journal_section(section: &str) -> WorkSessionKind {
    let lower = section.to_lowercase();
    if [
        "research requests executed",
        "search log",
        "pubmed",
        "crossref",
        "semantic scholar",
        "semantic-scholar",
        "book/research/notes/",
        "book/research/bibliography.md",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
    {
        return WorkSessionKind::Research;
    }
    if [
        "review",
        "révision",
        "réviser",
        "editing",
        "planning",
        "plan",
        "outline",
        "structure",
        "harmoniser",
        "restructurer",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
    {
        return WorkSessionKind::PlanningEditing;
    }
    WorkSessionKind::Writing
}

fn recommend_rhythm_mode(
    recent_sessions: &[WorkSessionKind],
    progress: &str,
    active_research_items: &[String],
) -> RhythmRecommendation {
    let _research_possible = !active_research_items.is_empty();
    if recent_sessions.is_empty() {
        return RhythmRecommendation::Writing;
    }

    let research_count = recent_sessions
        .iter()
        .filter(|kind| **kind == WorkSessionKind::Research)
        .count();
    if research_count * 100 / recent_sessions.len() > 5 {
        return RhythmRecommendation::Writing;
    }

    let recent_writing_streak = recent_sessions
        .iter()
        .take_while(|kind| **kind == WorkSessionKind::Writing)
        .count();
    if recent_writing_streak >= 5 && progress_names_planning_task(progress) {
        return RhythmRecommendation::Planning;
    }
    if recent_writing_streak >= 5 && progress_names_editing_task(progress) {
        return RhythmRecommendation::Editing;
    }

    RhythmRecommendation::Writing
}

fn operating_rhythm_prompt_guidance(
    journal: &str,
    progress: &str,
    active_research_items: &[String],
) -> String {
    let recent = classify_recent_sessions(journal, 20);
    let recommendation = recommend_rhythm_mode(&recent, progress, active_research_items);
    let writing = recent
        .iter()
        .filter(|kind| **kind == WorkSessionKind::Writing)
        .count();
    let planning_editing = recent
        .iter()
        .filter(|kind| **kind == WorkSessionKind::PlanningEditing)
        .count();
    let research = recent
        .iter()
        .filter(|kind| **kind == WorkSessionKind::Research)
        .count();

    format!(
        "Target rhythm: 80% writing, 15% planning/editing, 5% research. Recent classified sessions: writing {writing}, planning/editing {planning_editing}, research {research}, window {}. Deterministic rhythm recommendation: {recommendation}. This is a guardrail, not a random scheduler; no dice, no random choice. The explicit Mode in `book/project/progress.md` remains the final override. Never choose research only to satisfy the 5% target; research still requires exactly one active backlog item.",
        recent.len()
    )
}

fn recommend_next_mode(current_mode: OperatingMode, progress: &str) -> RecommendedModeTransition {
    match current_mode {
        OperatingMode::Research => RecommendedModeTransition::Writing,
        OperatingMode::Planning => {
            if progress_names_editing_task(progress) {
                RecommendedModeTransition::Editing
            } else {
                RecommendedModeTransition::Writing
            }
        }
        OperatingMode::Editing => {
            if progress_names_editing_task(progress) {
                RecommendedModeTransition::Editing
            } else {
                RecommendedModeTransition::Writing
            }
        }
        OperatingMode::Writing => RecommendedModeTransition::Writing,
    }
}

fn progress_names_planning_task(progress: &str) -> bool {
    let Some(task) = next_session_task(progress) else {
        return false;
    };
    let task = task.to_lowercase();
    [
        "planifier",
        "planning",
        "plan ",
        "outline",
        "structure",
        "architecture",
        "réorganiser",
        "reorganize",
    ]
    .iter()
    .any(|needle| task.contains(needle))
}

fn progress_names_editing_task(progress: &str) -> bool {
    let Some(task) = next_session_task(progress) else {
        return false;
    };
    let task = task.to_lowercase();
    [
        "réviser",
        "revision",
        "révision",
        "edit",
        "editing",
        "rework",
        "resserrer",
        "harmoniser",
        "restructurer",
        "couper",
        "alléger",
        "alleger",
        "lisser",
        "fluidifier",
        "stabiliser",
    ]
    .iter()
    .any(|needle| task.contains(needle))
}

fn same_chapter_writing_streak(journal: &str, progress: &str) -> usize {
    let Some(target) = next_session_file(progress) else {
        return 0;
    };
    if !target.starts_with("book/manuscript/chapters/") {
        return 0;
    }

    journal
        .split("\n## ")
        .filter(|section| !section.trim().is_empty())
        .filter(|section| !section.trim_start().starts_with("# Journal"))
        .take_while(|section| {
            classify_journal_section(section) == WorkSessionKind::Writing
                && section.contains(&target)
        })
        .count()
}

fn progress_names_writing_task(progress: &str) -> bool {
    if progress_names_editing_task(progress) || progress_names_planning_task(progress) {
        return false;
    }
    let task = next_session_task(progress).unwrap_or_default();
    let task = task.to_lowercase();
    let starts_like_writing = [
        "draft",
        "écrire",
        "ecrire",
        "développer",
        "developper",
        "rédiger",
        "rediger",
        "ajouter une section",
        "ébaucher",
        "ebaucher",
    ]
    .iter()
    .any(|needle| task.trim_start().starts_with(needle));
    let targets_chapter = next_session_file(progress)
        .is_some_and(|file| file.starts_with("book/manuscript/chapters/") && file.ends_with(".md"));

    starts_like_writing || targets_chapter
}

fn next_session_task(progress: &str) -> Option<String> {
    progress.lines().find_map(|line| {
        line.split_once("**Next Session Task:**")
            .map(|(_, task)| task.trim().to_string())
    })
}

fn mode_transition_prompt_guidance(
    current_mode: OperatingMode,
    active_research_items: &[String],
    progress: &str,
) -> String {
    let recommendation = recommend_next_mode(current_mode, progress);
    let reason = match current_mode {
        OperatingMode::Research if active_research_items.is_empty() => {
            "No active research backlog item remains, so the next mode should return to writing."
        }
        OperatingMode::Research => {
            "After completing the current active research item, return to writing by default. Staying in research requires an explicit override and exactly one active research backlog item."
        }
        OperatingMode::Planning if progress_names_writing_task(progress) => {
            "Planning has already selected a drafting/writing task. In the same `book/project/progress.md` update, change `Mode` to `writing` so the next run drafts instead of refining the plan again."
        }
        OperatingMode::Planning => {
            "Planning should normally hand the next session back to writing unless a specific editing task is designated. If the next task is drafting, writing, developing, or points to `book/manuscript/chapters/*.md`, set `Mode` to `writing`."
        }
        OperatingMode::Editing => {
            "Editing should hand the next session back to writing unless another targeted revision remains."
        }
        OperatingMode::Writing if progress_names_editing_task(progress) => {
            "The next task is phrased as editing/revision; update `book/project/progress.md` to set `Mode` to `editing` and do not expand the chapter as a writing day."
        }
        OperatingMode::Writing if progress_names_planning_task(progress) => {
            "The next task is phrased as planning; update `book/project/progress.md` to set `Mode` to `planning` and do not expand the chapter as a writing day."
        }
        OperatingMode::Writing => "Writing remains the default mode.",
    };

    format!(
        "Recommended next mode after this session: {recommendation}. {reason} Never transition into `research` unless `book/project/progress.md` contains exactly one active Research backlog item."
    )
}

fn drafting_cadence_prompt_guidance(mode: OperatingMode, progress: &str) -> String {
    if mode != OperatingMode::Writing {
        return "Drafting volume rules apply only in `writing` mode. In planning/editing/research, keep the work scoped to that mode and hand back to writing when appropriate.".to_string();
    }

    let task = next_session_task(progress).unwrap_or_else(|| {
        "No explicit Next Session Task found; choose the highest-priority unfinished manuscript chapter from `book/project/progress.md`.".to_string()
    });
    let target_file = next_session_file(progress)
        .unwrap_or_else(|| "the chapter file named by the progress table".to_string());

    let exact_requirement = writing_cadence_requirement(progress)
        .map(|requirement| {
            format!(
                " Existing target file: ~{} words. Required proposed file length: at least ~{} words.",
                requirement.existing_words, requirement.minimum_total
            )
        })
        .unwrap_or_default();

    format!(
        "Writing mode is a drafting day. Follow the Next Session Task as the default contract: {task}. Target file: {target_file}. If this task points to a chapter in `book/manuscript/chapters/`, write a substantial continuous manuscript section: aim for roughly 600-1,200 new words, and never submit a micro-edit. The runtime will reject chapter drafts that do not add at least ~400 words to an existing fragment, or reach at least ~600 words from a placeholder.{exact_requirement} If a writing task mixes drafting with cleanup, satisfy the new-prose word target first; only do secondary tightening after the target file is long enough. Prefer one coherent section over scattered edits. Update `book/project/progress.md` with the new approximate word count, status, and next atomic task. Do not spend the session polishing the introduction when progress names another priority chapter."
    )
}

fn next_session_file(progress: &str) -> Option<String> {
    let task_line = progress
        .lines()
        .find(|line| line.trim_start().starts_with("**Next Session Task:**"))?;
    for marker in ["**File:**", "**Fichier:**", "File:", "Fichier:"] {
        if let Some((_, rest)) = task_line.split_once(marker) {
            let file = rest.trim().trim_start_matches('|').trim();
            let file = file.split('|').next()?.trim();
            let file = file.trim_matches('`').trim();
            if !file.is_empty() {
                return Some(file.to_string());
            }
        }
    }
    None
}

fn existing_source_prompt_guidance() -> String {
    let sources = existing_verified_source_fingerprints();
    if sources.is_empty() {
        return "No existing verified sources were found in `book/research/notes/` or `book/research/bibliography.md`. If research is needed, keep it tied to the active backlog item.".to_string();
    }

    let mut lines = sources
        .iter()
        .take(12)
        .map(|source| {
            let citation = source
                .citation
                .as_deref()
                .unwrap_or("verified source without citation line");
            let doi = source
                .doi
                .as_ref()
                .map(|doi| format!(" DOI: {doi}."))
                .unwrap_or_default();
            format!("- `{}` — {citation}.{doi}", source.path)
        })
        .collect::<Vec<_>>();
    if sources.len() > lines.len() {
        lines.push(format!(
            "- … plus {} more verified source(s).",
            sources.len() - lines.len()
        ));
    }

    format!(
        "Existing verified sources to check before searching:\n{}\nIf one of these already covers the active need, integrate it into the manuscript or update its status toward `used-in-manuscript` instead of creating a duplicate source note.",
        lines.join("\n")
    )
}

fn existing_verified_source_fingerprints() -> Vec<VerifiedSourceFingerprint> {
    let mut paths = vec![PathBuf::from("book/research/bibliography.md")];
    if let Ok(entries) = fs::read_dir("book/research/notes") {
        paths.extend(
            entries
                .filter_map(Result::ok)
                .map(|entry| entry.path())
                .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some("md")),
        );
    }
    paths.sort();

    paths
        .into_iter()
        .filter_map(|path| {
            let path_str = path.to_string_lossy().to_string();
            let content = fs::read_to_string(&path).ok()?;
            Some(verified_source_fingerprints_for_content(
                &path_str, &content,
            ))
        })
        .flatten()
        .collect()
}

fn verified_source_fingerprints_for_content(
    path: &str,
    content: &str,
) -> Vec<VerifiedSourceFingerprint> {
    verified_source_blocks(content)
        .into_iter()
        .map(|block| VerifiedSourceFingerprint {
            path: path.to_string(),
            citation: verified_block_citation(&block),
            doi: extract_doi(&block),
        })
        .collect()
}

fn verified_block_citation(block: &str) -> Option<String> {
    block.lines().find_map(|line| {
        let lower = line.to_lowercase();
        (lower.contains("citation:") || lower.contains("citation :"))
            .then(|| normalize_source_line(line))
    })
}

fn extract_doi(text: &str) -> Option<String> {
    text.split_whitespace().find_map(|raw| {
        let token = raw
            .trim_matches(|ch: char| {
                ch == '`'
                    || ch == '*'
                    || ch == ','
                    || ch == ';'
                    || ch == ')'
                    || ch == ']'
                    || ch == '.'
            })
            .trim_start_matches("doi:")
            .trim_start_matches("DOI:")
            .trim_start_matches("https://doi.org/")
            .trim_start_matches("http://doi.org/");
        (token.starts_with("10.") && token.contains('/'))
            .then(|| token.trim_end_matches('/').to_lowercase())
    })
}

fn validate_research_requests_allowed(
    mode: OperatingMode,
    active_research_items: &[String],
    result: &Value,
) -> Result<(), String> {
    if !has_research_requests(result) {
        return Ok(());
    }
    if mode != OperatingMode::Research {
        return Err(format!(
            "research_requests are only allowed in explicit research mode; current mode is {mode}. Change `book/project/progress.md` to `Mode: research` for a targeted research sprint, or return a direct writing/editing/planning response without tool requests."
        ));
    }
    if active_research_items.is_empty() {
        return Err(
            "research_requests require exactly one active Research backlog item; add or activate one precise item in `book/project/progress.md` before running a research sprint."
                .to_string(),
        );
    }
    if active_research_items.len() > 1 {
        return Err(format!(
            "research_requests require exactly one active Research backlog item; found {} active items. Keep one `[active]` item and move the others to `[todo]`, `[blocked]`, or another status.",
            active_research_items.len()
        ));
    }
    Ok(())
}

fn operating_mode_prompt_guidance(mode: OperatingMode) -> String {
    let specific = match mode {
        OperatingMode::Writing => "Write or improve manuscript/progress material. Do not initiate external research proactively; use existing notes and sources unless the active task explicitly requires verification. If verification is needed, update the plan instead of requesting tools in this mode.",
        OperatingMode::Editing => "Revise, tighten, restructure, or harmonize existing material. Do not initiate external research proactively; mark citation gaps instead of requesting tools in this mode.",
        OperatingMode::Planning => "Clarify structure, priorities, or next tasks. Do not initiate external research proactively; add research needs to the plan instead of requesting tools in this mode.",
        OperatingMode::Research => "Run a targeted research sprint only for the explicit active research task. Request executable research tools before writing verified source notes.",
    };

    format!(
        "Mode: {mode}\nAllowed modes: writing, editing, planning, research\nRule: research is a targeted sprint, not the default behavior. The intended rhythm is roughly 80% writing, 15% planning/editing, 5% research.\nMode guidance: {specific}"
    )
}

/// Read every active `agent/skills/*/SKILL.md` file into a compact prompt section so
/// the model can follow the project's current writing/research procedures.
fn collect_skills() -> Result<String, String> {
    let skills_dir = Path::new("agent/skills");
    if !skills_dir.exists() {
        return Ok(String::new());
    }

    let mut skill_files: Vec<PathBuf> = fs::read_dir(skills_dir)
        .map_err(|e| format!("failed to read skills directory: {e}"))?
        .filter_map(Result::ok)
        .map(|entry| entry.path().join("SKILL.md"))
        .filter(|path| path.is_file())
        .collect();
    skill_files.sort();

    let mut out = String::new();
    for path in skill_files {
        let name = path
            .parent()
            .and_then(Path::file_name)
            .and_then(|s| s.to_str())
            .unwrap_or("unknown");
        out.push_str("## ");
        out.push_str(name);
        out.push_str("\n\n");
        out.push_str(&read_path_limited(&path, 4_000).unwrap_or_default());
        out.push_str("\n\n");
    }
    Ok(out)
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ResearchCommand {
    tool: String,
    args: Vec<String>,
}

#[derive(Debug, Clone)]
struct ResearchLogEntry {
    tool: String,
    command: Vec<String>,
    stdout: String,
    stderr: String,
    success: bool,
}

fn has_research_requests(result: &Value) -> bool {
    result
        .get("research_requests")
        .and_then(Value::as_array)
        .map(|requests| !requests.is_empty())
        .unwrap_or(false)
}

fn research_command_from_request(request: &Value) -> Result<ResearchCommand, String> {
    let tool_raw = request
        .get("tool")
        .and_then(Value::as_str)
        .ok_or_else(|| "research request missing string tool".to_string())?
        .trim();
    let tool = normalize_research_tool(tool_raw);
    let limit = request
        .get("limit")
        .and_then(Value::as_u64)
        .unwrap_or(5)
        .clamp(1, 10)
        .to_string();

    let mut args = Vec::new();
    match tool {
        "pubmed" | "crossref" | "semantic-scholar" | "who" | "ilo" | "eu-osha" | "academic" => {
            let query = research_query(request)?;
            args.push(tool.to_string());
            args.push(query);
            args.push("--limit".to_string());
            args.push(limit);
        }
        "arxiv" => {
            let query = research_query(request)?;
            args.push("arxiv".to_string());
            args.push(query);
            args.push("--max".to_string());
            args.push(limit);
        }
        "extract" => {
            let urls = request
                .get("urls")
                .and_then(Value::as_array)
                .ok_or_else(|| "extract request missing urls array".to_string())?;
            if urls.is_empty() || urls.len() > 3 {
                return Err("extract request must include 1-3 urls".to_string());
            }
            args.push("extract".to_string());
            for url in urls {
                let url = url
                    .as_str()
                    .ok_or_else(|| "extract urls must be strings".to_string())?;
                if !is_allowed_extract_url(url) {
                    return Err(format!("extract URL is not allowed: {url}"));
                }
                args.push(url.to_string());
            }
            args.push("--max-chars".to_string());
            args.push("12000".to_string());
        }
        other => return Err(format!("research tool is not allowed: {other}")),
    }

    Ok(ResearchCommand {
        tool: tool.to_string(),
        args,
    })
}

fn normalize_research_tool(tool: &str) -> &str {
    match tool {
        "semantic_scholar" => "semantic-scholar",
        "eu_osha" => "eu-osha",
        other => other,
    }
}

fn research_query(request: &Value) -> Result<String, String> {
    let query = request
        .get("query")
        .and_then(Value::as_str)
        .ok_or_else(|| "research request missing string query".to_string())?
        .trim();
    if query.is_empty() || query.len() > 300 {
        return Err("research query must be 1-300 characters".to_string());
    }
    Ok(query.to_string())
}

fn is_allowed_extract_url(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://"))
        && !url.contains(' ')
        && !url.contains('\n')
        && url.len() <= 500
}

fn execute_research_requests(result: &Value) -> Result<Vec<ResearchLogEntry>, String> {
    let requests = result
        .get("research_requests")
        .and_then(Value::as_array)
        .ok_or_else(|| "missing research_requests array".to_string())?;
    if requests.is_empty() || requests.len() > MAX_RESEARCH_REQUESTS_PER_SPRINT {
        return Err(format!(
            "research_requests must contain 1-{MAX_RESEARCH_REQUESTS_PER_SPRINT} entries per sprint"
        ));
    }

    let mut logs = Vec::new();
    for request in requests {
        let command = research_command_from_request(request)?;
        logs.push(run_research_command(&command)?);
    }
    Ok(logs)
}

fn run_research_command(command: &ResearchCommand) -> Result<ResearchLogEntry, String> {
    let output = Command::new("python3")
        .arg("scripts/search_tools.py")
        .args(&command.args)
        .output()
        .map_err(|e| format!("failed to run scripts/search_tools.py: {e}"))?;

    Ok(ResearchLogEntry {
        tool: command.tool.clone(),
        command: std::iter::once("python3".to_string())
            .chain(std::iter::once("scripts/search_tools.py".to_string()))
            .chain(command.args.clone())
            .collect(),
        stdout: limit_chars(&String::from_utf8_lossy(&output.stdout), 12_000),
        stderr: limit_chars(&String::from_utf8_lossy(&output.stderr), 2_000),
        success: output.status.success(),
    })
}

fn build_research_synthesis_prompt(
    day: &str,
    original_prompt: &str,
    research_plan: &Value,
    logs: &[ResearchLogEntry],
) -> Result<String, String> {
    let plan = serde_json::to_string_pretty(research_plan)
        .map_err(|e| format!("failed to format research plan: {e}"))?;
    let log_text = format_research_logs(logs);
    Ok(format!(
        r#"{original_prompt}

# Research execution results for day {day}

You previously requested research instead of direct file writes. The harness executed only allowlisted local commands. Use the real results below to produce the final direct-writing JSON now.

Rules for this second response:
- Return the direct writing JSON shape with `summary`, `zettel_title`, `journal_entry`, and `files`.
- Include a `Search log` in any research note you write, including the exact `Command:` line from the executed results below.
- Add at most one new `verified` source in this sprint.
- Every new `verified` source must include a cautious usable claim and an explicit limitation.
- A source may be `verified` only when supported by these command/API results or exact metadata already present in project context.
- If results are empty, rate-limited, or ambiguous, mark the source as `lead` or `candidate`, not `verified`.
- Do not request more tools in this second response.

## Research plan requested

```json
{plan}
```

## Executed command results

{log_text}
"#
    ))
}

fn build_verified_source_correction_prompt(
    day: &str,
    original_prompt: &str,
    attempted_result: &Value,
) -> Result<String, String> {
    let attempted = serde_json::to_string_pretty(attempted_result)
        .map_err(|e| format!("failed to format attempted result: {e}"))?;
    Ok(format!(
        r#"{original_prompt}

# Correction required for day {day}

Your previous response tried to mark one or more sources as `verified` without first requesting executable research. That would create false confidence.

Previous response:

```json
{attempted}
```

Return JSON again. Choose one:

1. If the current operating mode is `research` and you need verification, return the `research_requests` shape only. The harness will execute the allowed commands.
2. If the current operating mode is not `research`, do not request tools. Return the direct writing shape, but downgrade unsupported sources to `lead` or `needs-corroboration`, or update `book/project/progress.md` to schedule a later research sprint.
3. If you can make a useful direct improvement without verification, return the direct writing shape.

Do not mark any source as `verified` in a direct response unless the verification already exists in project context.
"#
    ))
}

fn result_claims_verified_sources(result: &Value) -> bool {
    let Some(files) = result.get("files").and_then(Value::as_array) else {
        return false;
    };
    files.iter().any(|entry| {
        let path = entry.get("path").and_then(Value::as_str).unwrap_or("");
        let content = entry.get("content").and_then(Value::as_str).unwrap_or("");
        is_research_source_path(path) && count_verified_source_markers(content) > 0
    })
}

fn validate_research_sprint_output(result: &Value) -> Result<(), String> {
    let Some(files) = result.get("files").and_then(Value::as_array) else {
        return Ok(());
    };

    let mut new_verified_sources = 0usize;
    for entry in files {
        let path = entry.get("path").and_then(Value::as_str).unwrap_or("");
        if !is_research_source_path(path) {
            continue;
        }
        let content = entry.get("content").and_then(Value::as_str).unwrap_or("");
        validate_existing_verified_sources_preserved(path, content)?;
        validate_no_duplicate_verified_sources(path, content)?;
        let proposed_verified = count_verified_source_markers(content);
        if proposed_verified == 0 {
            continue;
        }
        if !contains_search_log(content) {
            return Err(format!(
                "verified source file {path} must include a Search log with exact Command lines"
            ));
        }
        for block in verified_source_blocks(content) {
            if !contains_cautious_claim(&block) {
                return Err(format!(
                    "each verified source in {path} must include a cautious usable claim section"
                ));
            }
            if !contains_explicit_limit(&block) {
                return Err(format!(
                    "each verified source in {path} must include an explicit limitation section"
                ));
            }
        }

        new_verified_sources += new_verified_source_count(path, content);
    }

    if new_verified_sources > MAX_NEW_VERIFIED_SOURCES_PER_SPRINT {
        return Err(format!(
            "research sprint may add at most {MAX_NEW_VERIFIED_SOURCES_PER_SPRINT} new verified source; found {new_verified_sources}"
        ));
    }
    Ok(())
}

fn is_research_source_path(path: &str) -> bool {
    path.starts_with("book/research/notes/") || path == "book/research/bibliography.md"
}

fn validate_no_duplicate_verified_sources(
    path: &str,
    proposed_content: &str,
) -> Result<(), String> {
    let proposed = verified_source_fingerprints_for_content(path, proposed_content);
    for (idx, source) in proposed.iter().enumerate() {
        if let Some(doi) = &source.doi {
            if proposed
                .iter()
                .skip(idx + 1)
                .any(|other| other.doi.as_ref() == Some(doi))
            {
                return Err(format!(
                    "duplicate verified DOI in proposed source file {path}: {doi}"
                ));
            }
        }
        if let Some(citation) = &source.citation {
            if proposed
                .iter()
                .skip(idx + 1)
                .any(|other| other.citation.as_ref() == Some(citation))
            {
                return Err(format!(
                    "duplicate verified citation in proposed source file {path}: {citation}"
                ));
            }
        }
    }

    let existing = existing_verified_source_fingerprints();
    for source in proposed {
        let already_in_same_file = existing.iter().any(|existing_source| {
            existing_source.path == path && same_source_identity(existing_source, &source)
        });
        if already_in_same_file {
            continue;
        }

        if let Some(duplicate) = existing.iter().find(|existing_source| {
            existing_source.path != path && same_source_identity(existing_source, &source)
        }) {
            let identity = source
                .doi
                .as_deref()
                .or(source.citation.as_deref())
                .unwrap_or("unknown source identity");
            return Err(format!(
                "new verified source in {path} duplicates existing verified source in {}: {identity}",
                duplicate.path
            ));
        }
    }
    Ok(())
}

fn same_source_identity(a: &VerifiedSourceFingerprint, b: &VerifiedSourceFingerprint) -> bool {
    a.doi.is_some() && a.doi == b.doi || a.citation.is_some() && a.citation == b.citation
}

fn validate_existing_verified_sources_preserved(
    path: &str,
    proposed_content: &str,
) -> Result<(), String> {
    let Ok(existing_content) = fs::read_to_string(path) else {
        return Ok(());
    };
    let existing_count = count_verified_source_markers(&existing_content);
    let proposed_count = count_verified_source_markers(proposed_content);
    if proposed_count < existing_count {
        return Err(format!(
            "research sprint must not remove existing verified source markers from {path}"
        ));
    }

    let proposed_citations = verified_source_citations(proposed_content);
    for citation in verified_source_citations(&existing_content) {
        if !proposed_citations.contains(&citation) {
            return Err(format!(
                "research sprint must preserve existing verified citation in {path}: {citation}"
            ));
        }
    }
    Ok(())
}

fn new_verified_source_count(path: &str, proposed_content: &str) -> usize {
    let proposed = count_verified_source_markers(proposed_content);
    let existing = fs::read_to_string(path)
        .map(|content| count_verified_source_markers(&content))
        .unwrap_or(0);
    proposed.saturating_sub(existing)
}

fn verified_source_blocks(content: &str) -> Vec<String> {
    let lines = content.lines().collect::<Vec<_>>();
    lines
        .iter()
        .enumerate()
        .filter_map(|(status_idx, line)| {
            if !line_claims_verified_status(line) {
                return None;
            }
            let start = (0..=status_idx)
                .rev()
                .find(|idx| starts_source_boundary(lines[*idx]))
                .unwrap_or(0);
            let end = ((status_idx + 1)..lines.len())
                .find(|idx| starts_source_boundary(lines[*idx]))
                .unwrap_or(lines.len());
            Some(lines[start..end].join("\n"))
        })
        .collect()
}

fn starts_source_boundary(line: &str) -> bool {
    let trimmed = line.trim();
    trimmed == "---"
        || trimmed.starts_with("## Source")
        || trimmed.starts_with("### Source")
        || trimmed
            .strip_prefix("### ")
            .and_then(|rest| rest.chars().next())
            .map(|ch| ch.is_ascii_digit())
            .unwrap_or(false)
}

fn verified_source_citations(content: &str) -> Vec<String> {
    verified_source_blocks(content)
        .iter()
        .filter_map(|block| {
            block.lines().find_map(|line| {
                let lower = line.to_lowercase();
                (lower.contains("citation:") || lower.contains("citation :"))
                    .then(|| normalize_source_line(line))
            })
        })
        .collect()
}

fn normalize_source_line(line: &str) -> String {
    line.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn count_verified_source_markers(content: &str) -> usize {
    content
        .lines()
        .filter(|line| line_claims_verified_status(line))
        .count()
}

fn line_claims_verified_status(line: &str) -> bool {
    let line = line.to_lowercase();
    [
        "status: verified",
        "statut: verified",
        "statut : verified",
        "status : verified",
        "status: `verified`",
        "statut: `verified`",
        "status: **verified**",
        "statut: **verified**",
        "status: verified —",
        "**status**: **verified**",
        "**statut**: **verified**",
        "**status** : **verified**",
        "**statut** : **verified**",
    ]
    .iter()
    .any(|needle| line.contains(needle))
}

fn contains_search_log(content: &str) -> bool {
    let lower = content.to_lowercase();
    lower.contains("search log") && lower.contains("command:")
}

fn contains_cautious_claim(content: &str) -> bool {
    let lower = content.to_lowercase();
    [
        "claim prudent",
        "cautious claim",
        "usable claim",
        "claim utilisable",
        "claim sobre",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn contains_explicit_limit(content: &str) -> bool {
    let lower = content.to_lowercase();
    [
        "limite explicite",
        "limites explicites",
        "explicit limit",
        "explicit limits",
        "explicit limitation",
        "explicit limitations",
        "limitation explicite",
        "limitations explicites",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn format_research_logs(logs: &[ResearchLogEntry]) -> String {
    logs.iter()
        .enumerate()
        .map(|(idx, log)| {
            format!(
                "### Result {} — {}\n\n- Success: {}\n- Command: `{}`\n- stderr:\n```text\n{}\n```\n- stdout:\n```json\n{}\n```\n",
                idx + 1,
                log.tool,
                log.success,
                shell_words(&log.command),
                log.stderr.trim(),
                log.stdout.trim()
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn shell_words(words: &[String]) -> String {
    words
        .iter()
        .map(|word| {
            if word
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || "._/-:".contains(ch))
            {
                word.clone()
            } else {
                format!("'{}'", word.replace('\'', "'\\''"))
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Build the prompt for the meta-evolution loop from the contract and current skills.
fn build_skill_evolve_prompt() -> Result<String, String> {
    let contract = read_text("agent/skills/skill-evolve/CONTRACT.md", 8_000)
        .ok_or_else(|| "missing agent/skills/skill-evolve/CONTRACT.md".to_string())?;
    let journal = read_text("agent/skills/_journal.md", 6_000).unwrap_or_default();
    let skills = collect_skills()?;

    Ok(format!(
        r#"You are Book Sprout improving its own procedural skills.

Make at most ONE small, durable, behavior-changing improvement to exactly one existing skill.
If you cannot find a concrete weakness, return a skip object.

Rules:
- Return JSON only. No markdown fence.
- Prefer a clean skip over a cosmetic rewrite.
- Target exactly one existing `agent/skills/<name>/SKILL.md` file.
- Do not target `agent/skills/skill-evolve/SKILL.md` while implementing this loop.
- Do not write `agent/skills/_journal.md`; the harness writes the journal entry.
- `strong_idea_title` must name the behavioral improvement itself.
- Do not mention vendors, infrastructure, tools, process, scripts, workflows, runs, cycles, updates, commits, or placeholders in `strong_idea_title`.
- Keep output modest.

For a real mutation, use this JSON shape:
{{
  "target_skill": "agent/skills/<name>/SKILL.md",
  "observed_gap": "specific weakness, ambiguity, or repeated failure in the current skill",
  "mutation_summary": "one sentence describing the behavior-changing improvement",
  "strong_idea_title": "English Title Case, short, idea-focused title for the improvement",
  "journal_entry": "short note explaining what changed, why it helps, and one limitation or uncertainty",
  "files": [
    {{"path": "agent/skills/<name>/SKILL.md", "content": "complete updated file content"}}
  ]
}}

For a clean skip, use this JSON shape:
{{
  "skip": true,
  "reason": "why no concrete behavior-changing mutation is safe right now"
}}

# Skill evolution contract

{contract}

# Existing skill evolution journal

{journal}

# Active skills

{skills}
"#
    ))
}

/// Route the prompt to the configured model provider; currently only OpenAI is
/// implemented, but the match keeps provider swapping explicit.
fn call_model(prompt: &str) -> Result<String, String> {
    let provider = env::var("MODEL_PROVIDER").unwrap_or_else(|_| "openai".to_string());
    match provider.to_lowercase().as_str() {
        "openai" => call_openai(prompt),
        other => Err(format!(
            "unsupported MODEL_PROVIDER={other:?}. Supported providers: openai"
        )),
    }
}

/// Call the OpenAI-compatible Responses API via `curl` and return the assistant
/// text from the JSON response, with API errors surfaced as readable strings.
fn call_openai(prompt: &str) -> Result<String, String> {
    let api_key = env::var("OPENAI_API_KEY").map_err(|_| {
        "OPENAI_API_KEY is not set. Add the OpenAI-compatible API token as a GitHub secret or environment variable.".to_string()
    })?;
    let payload = json!({
        "model": model_name(),
        "input": prompt,
        "temperature": 0.7,
    });
    let responses_url = openai_responses_url();

    let mut child = Command::new("curl")
        .args([
            "-sS",
            &responses_url,
            "-H",
            &format!("Authorization: Bearer {api_key}"),
            "-H",
            "Content-Type: application/json",
            "-d",
            "@-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to spawn curl: {e}"))?;

    {
        let stdin = child
            .stdin
            .as_mut()
            .ok_or_else(|| "failed to open curl stdin".to_string())?;
        stdin
            .write_all(payload.to_string().as_bytes())
            .map_err(|e| format!("failed to write request payload: {e}"))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("failed to wait for curl: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "curl failed: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }

    let response: Value = serde_json::from_slice(&output.stdout).map_err(|e| {
        format!(
            "OpenAI returned invalid JSON: {e}\n{}",
            String::from_utf8_lossy(&output.stdout)
        )
    })?;

    if let Some(error) = response.get("error") {
        if !error.is_null() {
            return Err(format!("OpenAI API error: {error}"));
        }
    }

    extract_response_text(&response)
        .ok_or_else(|| format!("could not find text in OpenAI response: {response}"))
}

/// Resolve the model name from generic `MODEL_NAME`, legacy `OPENAI_MODEL`, or
/// the project default.
fn model_name() -> String {
    env::var("MODEL_NAME")
        .or_else(|_| env::var("OPENAI_MODEL"))
        .unwrap_or_else(|_| DEFAULT_MODEL.to_string())
}

/// Resolve the OpenAI-compatible Responses endpoint. Defaults to the private
/// Cliproxy endpoint reachable after the GitHub runner joins Tailscale, while
/// allowing local overrides with `OPENAI_BASE_URL`.
fn openai_responses_url() -> String {
    let base_url =
        env::var("OPENAI_BASE_URL").unwrap_or_else(|_| DEFAULT_OPENAI_BASE_URL.to_string());
    responses_url_from_base(&base_url)
}

fn responses_url_from_base(base_url: &str) -> String {
    format!("{}/responses", base_url.trim_end_matches('/'))
}

/// Extract assistant text from either the convenience `output_text` field or
/// the nested Responses API `output[].content[].text` blocks.
fn extract_response_text(response: &Value) -> Option<String> {
    if let Some(text) = response.get("output_text").and_then(Value::as_str) {
        return Some(text.to_string());
    }

    let output = response.get("output")?.as_array()?;
    let mut texts = Vec::new();
    for item in output {
        if let Some(content) = item.get("content").and_then(Value::as_array) {
            for block in content {
                if let Some(text) = block.get("text").and_then(Value::as_str) {
                    texts.push(text.to_string());
                }
            }
        }
    }
    if texts.is_empty() {
        None
    } else {
        Some(texts.join("\n"))
    }
}

/// Parse the model's required JSON object, tolerating accidental surrounding
/// prose by extracting the first outer `{ ... }` block as a fallback.
fn parse_model_json(raw: &str) -> Result<Value, String> {
    let trimmed = raw.trim();
    if let Ok(value) = serde_json::from_str(trimmed) {
        return Ok(value);
    }

    let start = trimmed
        .find('{')
        .ok_or_else(|| format!("model did not return JSON: {}", truncate_for_error(trimmed)))?;
    let end = trimmed
        .rfind('}')
        .ok_or_else(|| format!("model did not return JSON: {}", truncate_for_error(trimmed)))?;
    serde_json::from_str(&trimmed[start..=end]).map_err(|e| {
        format!(
            "model returned invalid JSON: {e}\n{}",
            truncate_for_error(trimmed)
        )
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct WritingCadenceRequirement {
    target_path: String,
    existing_words: usize,
    minimum_total: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct WritingCadenceTooShort {
    target_path: String,
    existing_words: usize,
    proposed_words: usize,
    minimum_total: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum WritingCadenceError {
    TooShort(WritingCadenceTooShort),
    Other(String),
}

impl fmt::Display for WritingCadenceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            WritingCadenceError::TooShort(error) => write!(
                f,
                "writing mode must make substantial chapter progress on {}: existing ~{} words, proposed ~{}, required at least ~{}. Draft one coherent section instead of micro-edits.",
                error.target_path,
                error.existing_words,
                error.proposed_words,
                error.minimum_total
            ),
            WritingCadenceError::Other(message) => f.write_str(message),
        }
    }
}

fn writing_cadence_requirement(progress: &str) -> Option<WritingCadenceRequirement> {
    let target_path = next_session_file(progress)?;
    if !target_path.starts_with("book/manuscript/chapters/") || !target_path.ends_with(".md") {
        return None;
    }

    let existing = read_text(&target_path, 200_000).unwrap_or_default();
    let existing_words = manuscript_word_count(&existing);
    let minimum_total = if existing_words < 150 {
        600
    } else {
        existing_words.saturating_add(400)
    };

    Some(WritingCadenceRequirement {
        target_path,
        existing_words,
        minimum_total,
    })
}

#[cfg(test)]
fn validate_writing_cadence_output(
    mode: OperatingMode,
    progress: &str,
    result: &Value,
) -> Result<(), String> {
    validate_writing_cadence_output_detailed(mode, progress, result)
        .map_err(|error| error.to_string())
}

fn canonical_progress_target(progress: &str) -> Option<String> {
    next_session_file(progress).filter(|path| is_canonical_chapter_path(path))
}

fn result_writes_path(result: &Value, target_path: &str) -> bool {
    result
        .get("files")
        .and_then(Value::as_array)
        .is_some_and(|files| {
            files.iter().any(|entry| {
                entry
                    .get("path")
                    .and_then(Value::as_str)
                    .is_some_and(|path| path == target_path)
            })
        })
}

fn validate_canonical_progress_target(progress: &str, result: &Value) -> Result<(), String> {
    let Some(target_path) = canonical_progress_target(progress) else {
        return Ok(());
    };
    if result_writes_path(result, &target_path) {
        return Ok(());
    }

    Err(format!(
        "current progress task targets canonical chapter `{target_path}`. Return a direct edit for that exact `book/manuscript/chapters/**` file; do not create only a review, prose patch, planning note, handoff, or diagnostic artifact."
    ))
}

fn validate_or_retry_canonical_progress_target<F>(
    progress: &str,
    original_prompt: &str,
    result: Value,
    mut model_call: F,
) -> Result<Value, String>
where
    F: FnMut(&str) -> Result<String, String>,
{
    match validate_canonical_progress_target(progress, &result) {
        Ok(()) => Ok(result),
        Err(error) => {
            let correction_prompt = build_canonical_progress_target_correction_prompt(
                original_prompt,
                &result,
                &error,
            )?;
            let corrected = parse_model_json(&model_call(&correction_prompt)?)?;
            validate_canonical_progress_target(progress, &corrected).map_err(|second_error| {
                format!(
                    "canonical progress target correction failed after one retry: {second_error}"
                )
            })?;
            Ok(corrected)
        }
    }
}

fn build_canonical_progress_target_correction_prompt(
    original_prompt: &str,
    previous_result: &Value,
    error: &str,
) -> Result<String, String> {
    let previous = serde_json::to_string_pretty(previous_result)
        .map_err(|e| format!("failed to format previous canonical-target result: {e}"))?;
    Ok(format!(
        r#"{original_prompt}

# Canonical chapter target correction required

{error}

Your previous JSON did not update the canonical chapter named by `book/project/progress.md`.

Revise your previous JSON and return a complete direct-writing JSON object again.

Rules for the correction:
- Edit the exact canonical chapter file named in the current `Next Session Task`.
- Do not create `book/editorial/active/**`, `book/research/notes/**`, handoff, patch proposal, or another planning artifact as the main output.
- Keep the edit corrective and non-expansive when the task asks for polish.
- Keep output JSON-only, using the same direct-writing shape as before.

Previous JSON that missed the canonical target:

{previous}
"#,
    ))
}

fn validate_writing_cadence_output_detailed(
    mode: OperatingMode,
    progress: &str,
    result: &Value,
) -> Result<(), WritingCadenceError> {
    if mode != OperatingMode::Writing {
        return Ok(());
    }
    let Some(requirement) = writing_cadence_requirement(progress) else {
        return Ok(());
    };

    let files = result
        .get("files")
        .and_then(Value::as_array)
        .ok_or_else(|| {
            WritingCadenceError::Other(
                "model JSON must include files for writing cadence validation".to_string(),
            )
        })?;
    let Some(entry) = files.iter().find(|entry| {
        entry
            .get("path")
            .and_then(Value::as_str)
            .is_some_and(|path| path == requirement.target_path)
    }) else {
        return Err(WritingCadenceError::Other(format!(
            "writing mode must update the Next Session Task chapter file from book/project/progress.md: {}",
            requirement.target_path
        )));
    };

    let proposed = entry
        .get("content")
        .and_then(Value::as_str)
        .ok_or_else(|| {
            WritingCadenceError::Other(
                "target chapter file entry missing string content".to_string(),
            )
        })?;
    let proposed_words = manuscript_word_count(proposed);
    if proposed_words < requirement.minimum_total {
        return Err(WritingCadenceError::TooShort(WritingCadenceTooShort {
            target_path: requirement.target_path,
            existing_words: requirement.existing_words,
            proposed_words,
            minimum_total: requirement.minimum_total,
        }));
    }

    Ok(())
}

fn validate_or_retry_writing_cadence(
    mode: OperatingMode,
    progress: &str,
    original_prompt: &str,
    result: Value,
    has_research_log: bool,
) -> Result<Value, String> {
    validate_or_retry_writing_cadence_with_model(
        mode,
        progress,
        original_prompt,
        result,
        has_research_log,
        call_model,
    )
}

fn validate_or_retry_writing_cadence_with_model<F>(
    mode: OperatingMode,
    progress: &str,
    original_prompt: &str,
    result: Value,
    has_research_log: bool,
    mut model_call: F,
) -> Result<Value, String>
where
    F: FnMut(&str) -> Result<String, String>,
{
    match validate_writing_cadence_output_detailed(mode, progress, &result) {
        Ok(()) => Ok(result),
        Err(WritingCadenceError::TooShort(error))
            if mode == OperatingMode::Writing && !has_research_log =>
        {
            let correction_prompt =
                build_writing_cadence_correction_prompt(original_prompt, &result, &error)?;
            let corrected = parse_model_json(&model_call(&correction_prompt)?)?;
            if has_research_requests(&corrected) {
                return Err("writing cadence correction must return direct writing JSON, not research_requests".to_string());
            }
            if result_claims_verified_sources(&corrected) {
                return Err("writing cadence correction attempted to write verified sources without executed research_requests".to_string());
            }
            validate_writing_cadence_output_detailed(mode, progress, &corrected).map_err(
                |error| {
                    format!(
                        "writing cadence correction was still too short after one retry: {error}"
                    )
                },
            )?;
            Ok(corrected)
        }
        Err(error) => Err(error.to_string()),
    }
}

fn build_writing_cadence_correction_prompt(
    original_prompt: &str,
    previous_result: &Value,
    error: &WritingCadenceTooShort,
) -> Result<String, String> {
    let previous = serde_json::to_string_pretty(previous_result)
        .map_err(|e| format!("failed to format previous writing result: {e}"))?;
    Ok(format!(
        r#"{original_prompt}

# Writing cadence correction required

Your previous direct-writing JSON targeted the right chapter, but it was too short for a `writing` session.

Target file: `{target_path}`.
Existing target file: ~{existing_words} words.
Your proposed target file: ~{proposed_words} words.
Required proposed file length: at least ~{minimum_total} words.

Revise your previous JSON and return a complete direct-writing JSON object again.

Rules for the correction:
- Keep the same target file: `{target_path}`.
- Do not switch to another chapter or polish the introduction.
- Do not return `research_requests`.
- Do not add new `Status: verified` sources or new bibliography verification.
- Do not remove existing manuscript material unless it is immediately replaced by a longer, coherent section.
- Develop one continuous manuscript section until the target file is at or above the required length.
- Keep output JSON-only, using the same direct-writing shape as before.

Previous JSON that was too short:

{previous}
"#,
        target_path = error.target_path,
        existing_words = error.existing_words,
        proposed_words = error.proposed_words,
        minimum_total = error.minimum_total,
    ))
}

fn manuscript_word_count(text: &str) -> usize {
    text.split_whitespace()
        .filter(|word| word.chars().any(|ch| ch.is_alphabetic()))
        .count()
}

fn priority_target_file_context(progress: &str) -> String {
    let Some(file) = next_session_file(progress) else {
        return "No parseable priority file from `book/project/progress.md`.".to_string();
    };
    if !file.starts_with("book/manuscript/chapters/") || !file.ends_with(".md") {
        return format!(
            "Priority file `{file}` is not a canonical chapter; use the normal project context."
        );
    }
    let text = read_text(&file, 80_000).unwrap_or_default();
    if text.is_empty() {
        return format!("Priority chapter `{file}` is empty or unreadable; create it if needed.");
    }
    format!(
        "Complete current content of `{file}`. Preserve it, append or integrate the required new section, and return the complete updated file content in JSON:\n\n{text}"
    )
}

const MAX_ACTIVE_EDITORIAL_REVIEWS: usize = 3;
const MAX_LOCKED_EDITORIAL_APPLICATIONS: usize = 2;

#[derive(Debug, Clone)]
struct LockedEditorialApplication {
    review_path: String,
    target_path: String,
    review_text: String,
    chapter_text: String,
}

fn locked_editorial_applications_context() -> String {
    locked_editorial_applications_context_with_blocked(blocked_chapter_files_from_env())
}

fn locked_editorial_applications_context_with_blocked(
    blocked_chapter_files: BTreeSet<String>,
) -> String {
    let all_applications = locked_editorial_applications();
    let (blocked_applications, applications): (Vec<_>, Vec<_>) = all_applications
        .into_iter()
        .partition(|application| blocked_chapter_files.contains(&application.target_path));

    let mut out = String::new();
    if !blocked_applications.is_empty() {
        out.push_str("Some locked editorial applications are blocked by open chapter PRs. They are not actionable until the owning PR is merged/closed, unless the human explicitly asks to continue, revise, or replace that PR. Do not apply these blocked locked edits in this run.\n");
        for application in &blocked_applications {
            out.push_str(&format!(
                "\n## Blocked locked application `{}`\n\nTarget canonical chapter already owned by an open PR: `{}`\n",
                application.review_path, application.target_path
            ));
        }
    }

    if applications.is_empty() {
        if out.is_empty() {
            return "No locked editorial applications with an inferable canonical chapter target."
                .to_string();
        }
        out.push_str("\nNo actionable locked editorial applications remain after filtering blocked chapter PR targets. Choose a non-overlapping canonical manuscript edit or another durable improvement.\n");
        return out;
    }

    let omitted = applications
        .len()
        .saturating_sub(MAX_LOCKED_EDITORIAL_APPLICATIONS);
    out.push_str("At least one active editorial review is locked for direct application. Do not create another note/review/map/handoff about these same scopes. Apply one locked edit to its canonical chapter so the workflow can open a mature-manuscript PR, or choose a truly non-overlapping canonical prose edit.\n");

    for application in applications
        .into_iter()
        .take(MAX_LOCKED_EDITORIAL_APPLICATIONS)
    {
        out.push_str(&format!(
            "\n## Locked application `{}`\n\nTarget canonical chapter: `{}`\n\n### Review / patch excerpt\n\n{}\n\n### Complete current target chapter\n\n{}\n",
            application.review_path,
            application.target_path,
            truncate_chars(&application.review_text, 6_000),
            application.chapter_text
        ));
    }

    if omitted > 0 {
        out.push_str(&format!(
            "\nAdditional locked editorial applications omitted: {omitted}. Finish the injected locked applications before creating new prose reviews.\n"
        ));
    }

    out
}

fn blocked_chapter_files_from_env() -> BTreeSet<String> {
    env::var("BLOCKED_CHAPTER_FILES")
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|path| is_canonical_chapter_path(path))
        .map(ToOwned::to_owned)
        .collect()
}

fn locked_editorial_applications() -> Vec<LockedEditorialApplication> {
    let mut applications = Vec::new();
    for path in sorted_markdown_paths("book/editorial/active") {
        let review_path = path.to_string_lossy().to_string();
        let review_text = read_text(&review_path, 30_000).unwrap_or_default();
        if !matches!(
            frontmatter_value(&review_text, "status").as_deref(),
            Some("open" | "partially_addressed")
        ) || frontmatter_value(&review_text, "application_locked").as_deref() != Some("true")
        {
            continue;
        }

        let Some(target_path) = infer_locked_application_target_path(&review_text) else {
            continue;
        };
        let chapter_text = read_text(&target_path, 80_000).unwrap_or_default();
        if chapter_text.is_empty() {
            continue;
        }
        applications.push(LockedEditorialApplication {
            review_path,
            target_path,
            review_text,
            chapter_text,
        });
    }

    applications.sort_by(|left, right| left.review_path.cmp(&right.review_path));
    applications
}

fn infer_locked_application_target_path(review_text: &str) -> Option<String> {
    if let Some(path) =
        frontmatter_value(review_text, "target_file").filter(|path| is_canonical_chapter_path(path))
    {
        return Some(path);
    }

    for token in review_text.split(|ch: char| {
        ch.is_whitespace()
            || ch == '`'
            || ch == ','
            || ch == ')'
            || ch == '('
            || ch == ':'
            || ch == ';'
    }) {
        let cleaned = token.trim_matches(|ch: char| {
            ch == '`' || ch == '.' || ch == ',' || ch == ')' || ch == '(' || ch == ':' || ch == ';'
        });
        if is_canonical_chapter_path(cleaned) {
            return Some(cleaned.to_string());
        }
    }

    let scope = frontmatter_value(review_text, "scope")?;
    chapter_path_from_scope(&scope)
}

fn chapter_path_from_scope(scope: &str) -> Option<String> {
    let normalized = scope.to_lowercase();
    if normalized.contains("conclusion") {
        return canonical_chapter_path_by_prefix("10");
    }
    if normalized.contains("introduction") {
        return canonical_chapter_path_by_prefix("00");
    }
    if let Some(number) = first_number_in_text(&normalized) {
        return canonical_chapter_path_by_prefix(&format!("{number:02}"));
    }
    None
}

fn canonical_chapter_path_by_prefix(prefix: &str) -> Option<String> {
    sorted_markdown_paths("book/manuscript/chapters")
        .into_iter()
        .map(|path| path.to_string_lossy().to_string())
        .find(|path| {
            Path::new(path)
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with(&format!("{prefix}-")))
        })
}

fn first_number_in_text(text: &str) -> Option<u32> {
    let mut digits = String::new();
    for ch in text.chars() {
        if ch.is_ascii_digit() {
            digits.push(ch);
        } else if !digits.is_empty() {
            break;
        }
    }
    if digits.is_empty() {
        None
    } else {
        digits.parse().ok()
    }
}

fn is_canonical_chapter_path(path: &str) -> bool {
    path.starts_with("book/manuscript/chapters/") && path.ends_with(".md")
}

fn active_editorial_reviews_context(progress: &str) -> String {
    active_editorial_reviews_context_with_blocked(progress, blocked_chapter_files_from_env())
}

fn active_editorial_reviews_context_with_blocked(
    progress: &str,
    blocked_chapter_files: BTreeSet<String>,
) -> String {
    format_active_editorial_reviews(actionable_active_editorial_reviews(
        progress,
        blocked_chapter_files,
    ))
}

fn actionable_active_editorial_reviews(
    progress: &str,
    blocked_chapter_files: BTreeSet<String>,
) -> Vec<String> {
    let target_scope = target_review_scope(progress);
    let mut active_reviews = Vec::new();
    for path in sorted_markdown_paths("book/editorial/active") {
        let path_str = path.to_string_lossy().to_string();
        let text = read_text(&path_str, 30_000).unwrap_or_default();
        if !matches!(
            frontmatter_value(&text, "status").as_deref(),
            Some("open" | "partially_addressed")
        ) {
            continue;
        }
        if locked_review_targets_blocked_chapter(&text, &blocked_chapter_files) {
            continue;
        }

        let rank = editorial_review_scope_rank(target_scope.as_deref(), &text);
        active_reviews.push((
            rank,
            path_str.clone(),
            format!("## `{path_str}`\n\n{}\n", truncate_chars(&text, 6_000)),
        ));
    }

    active_reviews.sort_by(|left, right| left.0.cmp(&right.0).then_with(|| left.1.cmp(&right.1)));
    active_reviews
        .into_iter()
        .map(|(_, _, review)| review)
        .collect()
}

fn locked_review_targets_blocked_chapter(
    review_text: &str,
    blocked_chapter_files: &BTreeSet<String>,
) -> bool {
    frontmatter_value(review_text, "application_locked").as_deref() == Some("true")
        && infer_locked_application_target_path(review_text)
            .is_some_and(|target_path| blocked_chapter_files.contains(&target_path))
}

fn target_review_scope(progress: &str) -> Option<String> {
    let file = next_session_file(progress)?;
    chapter_scope_from_path(&file)
}

fn chapter_scope_from_path(file: &str) -> Option<String> {
    let name = Path::new(file).file_name()?.to_str()?;
    let Some((prefix, rest)) = name.split_once('-') else {
        return None;
    };
    if prefix == "00" || rest.contains("introduction") {
        return Some("introduction".to_string());
    }
    if rest.contains("conclusion") {
        return Some("conclusion".to_string());
    }
    let chapter_number = prefix.trim_start_matches('0');
    if chapter_number.is_empty() || !chapter_number.chars().all(|ch| ch.is_ascii_digit()) {
        return None;
    }
    Some(format!("chapter-{chapter_number}"))
}

fn editorial_review_scope_rank(target_scope: Option<&str>, text: &str) -> usize {
    let review_scope = frontmatter_value(text, "scope");
    match (target_scope, review_scope.as_deref()) {
        (Some(target), Some(scope)) if scope == target => 0,
        (_, Some("manuscript")) => 1,
        _ => 2,
    }
}

fn format_active_editorial_reviews(active_reviews: Vec<String>) -> String {
    if active_reviews.is_empty() {
        "No active editorial reviews found.".to_string()
    } else {
        let total = active_reviews.len();
        let omitted = total.saturating_sub(MAX_ACTIVE_EDITORIAL_REVIEWS);
        let mut context = active_reviews
            .into_iter()
            .take(MAX_ACTIVE_EDITORIAL_REVIEWS)
            .collect::<Vec<_>>()
            .join("\n");
        if omitted > 0 {
            context.push_str(&format!(
                "\n\nAdditional active editorial reviews omitted: {omitted}."
            ));
        }
        context
    }
}

fn frontmatter_value(text: &str, key: &str) -> Option<String> {
    let mut lines = text.lines();
    if lines.next()? != "---" {
        return None;
    }

    for line in lines {
        if line == "---" {
            return None;
        }
        let Some((found_key, value)) = line.split_once(':') else {
            continue;
        };
        if found_key.trim() == key {
            let value = value.trim().trim_matches('"').trim_matches('\'');
            return Some(value.to_string());
        }
    }
    None
}

fn build_manuscript_map(progress: &str) -> String {
    let priority_file = next_session_file(progress);
    let mut out = String::new();

    out.push_str("This is a synthetic map, not a full manuscript dump. Use it to avoid duplicating work and to notice non-canonical historical fragments.\n");
    if let Some(file) = &priority_file {
        out.push_str(&format!(
            "\nPriority file from Next Session Task: `{file}`.\n"
        ));
    } else {
        out.push_str(
            "\nPriority file from Next Session Task: not parseable; rely on the progress table.\n",
        );
    }

    out.push_str("\n## Canonical chapters\n");
    let chapter_paths = sorted_markdown_paths("book/manuscript/chapters");
    if chapter_paths.is_empty() {
        out.push_str("- No canonical chapters found under `book/manuscript/chapters/`.\n");
    } else {
        for path in chapter_paths {
            let text = read_text(path.to_string_lossy().as_ref(), 80_000).unwrap_or_default();
            let title = markdown_title(&text).unwrap_or_else(|| path_file_name(&path));
            let words = manuscript_word_count(&text);
            let marker = if Some(path.to_string_lossy().to_string()) == priority_file {
                " — CURRENT PRIORITY"
            } else {
                ""
            };
            out.push_str(&format!(
                "- `{}` — ~{} words — {}{}\n",
                path.to_string_lossy(),
                words,
                title,
                marker
            ));
        }
    }

    out.push_str("\n## Historical non-canonical manuscript fragments\n");
    append_file_inventory(
        &mut out,
        "book/archive/fragments-before-current-plan",
        "historical manuscript fragment",
    );

    out.push_str("\n## Research notes\n");
    append_file_inventory(&mut out, "book/research/notes", "note");

    out.push_str("\n## Editorial reviews\n");
    append_file_inventory(&mut out, "book/editorial/active", "active review");

    if let Some(file) = priority_file {
        if let Some(text) = read_text(&file, 8_000) {
            out.push_str("\n## Priority file excerpt\n");
            out.push_str(&format!("Excerpt from `{file}` so the agent works on the named chapter rather than the always-loaded introduction:\n\n"));
            out.push_str(&truncate_chars(&text, 1_800));
            out.push('\n');
        }
    }

    out
}

fn append_file_inventory(out: &mut String, root: &str, label: &str) {
    let paths = sorted_markdown_paths(root);
    if paths.is_empty() {
        out.push_str(&format!("- No {label} files found under `{root}/`.\n"));
        return;
    }

    let total = paths.len();
    if total > 40 {
        out.push_str(&format!("- Showing first 40 of {total} {label} files; inspect `{root}/` directly if the needed file is missing from this compact map.\n"));
    }

    for path in paths.into_iter().take(40) {
        let text = read_text(path.to_string_lossy().as_ref(), 20_000).unwrap_or_default();
        let title = markdown_title(&text).unwrap_or_else(|| path_file_name(&path));
        let words = manuscript_word_count(&text);
        out.push_str(&format!(
            "- `{}` — ~{} words — {}\n",
            path.to_string_lossy(),
            words,
            title
        ));
    }
}

fn sorted_markdown_paths(root: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    collect_markdown_paths(Path::new(root), &mut paths);
    paths.sort_by(|a, b| a.to_string_lossy().cmp(&b.to_string_lossy()));
    paths
}

fn collect_markdown_paths(root: &Path, paths: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_markdown_paths(&path, paths);
        } else if path.extension().is_some_and(|ext| ext == "md") {
            paths.push(path);
        }
    }
}

fn markdown_title(text: &str) -> Option<String> {
    text.lines()
        .find_map(|line| line.strip_prefix("# ").map(str::trim))
        .filter(|title| !title.is_empty())
        .map(ToString::to_string)
}

fn path_file_name(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("untitled")
        .to_string()
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut truncated: String = text.chars().take(max_chars).collect();
    truncated.push_str("\n[…]");
    truncated
}

/// Apply the model's proposed file writes after validating the JSON shape and
/// enforcing the allowed write scope.
fn write_model_files(result: &Value) -> Result<Vec<String>, String> {
    let files = result
        .get("files")
        .and_then(Value::as_array)
        .ok_or_else(|| "model JSON must include a non-empty files array".to_string())?;
    if files.is_empty() {
        return Err("model JSON must include a non-empty files array".to_string());
    }

    let mut written = Vec::new();
    for entry in files.iter().take(5) {
        let path = entry
            .get("path")
            .and_then(Value::as_str)
            .ok_or_else(|| "file entry missing string path".to_string())?;
        let content = entry
            .get("content")
            .and_then(Value::as_str)
            .ok_or_else(|| "file entry missing string content".to_string())?;
        if !is_allowed_write_path(path) {
            return Err(format!("refusing to write disallowed path: {path}"));
        }
        let target = Path::new(path);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("failed to create {}: {e}", parent.display()))?;
        }
        fs::write(target, format!("{}\n", content.trim_end()))
            .map_err(|e| format!("failed to write {path}: {e}"))?;
        written.push(path.to_string());
    }
    Ok(written)
}

/// Validate that a proposed skill mutation matches the contract's narrow scope.
fn validate_skill_evolution_result(result: Value) -> Result<Value, String> {
    if result.get("skip").and_then(Value::as_bool).unwrap_or(false) {
        let reason = result
            .get("reason")
            .and_then(Value::as_str)
            .unwrap_or("model chose to skip");
        return Err(format!("model chose to skip: {reason}"));
    }

    let target_skill = result
        .get("target_skill")
        .and_then(Value::as_str)
        .ok_or_else(|| "missing string target_skill".to_string())?;
    if !is_allowed_skill_target(target_skill) {
        return Err(format!("invalid target_skill: {target_skill}"));
    }
    if !Path::new(target_skill).is_file() {
        return Err(format!("target_skill does not exist: {target_skill}"));
    }

    for field in [
        "observed_gap",
        "mutation_summary",
        "strong_idea_title",
        "journal_entry",
    ] {
        let value = result
            .get(field)
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        if value.is_empty() {
            return Err(format!("missing non-empty {field}"));
        }
    }
    validated_skill_evolve_title(&result)?;

    let files = result
        .get("files")
        .and_then(Value::as_array)
        .ok_or_else(|| "missing files array".to_string())?;
    if files.len() != 1 {
        return Err("skill evolution must write exactly one skill file".to_string());
    }

    let path = files[0]
        .get("path")
        .and_then(Value::as_str)
        .ok_or_else(|| "file entry missing string path".to_string())?;
    if path != target_skill {
        return Err(format!(
            "file path {path} must match target_skill {target_skill}"
        ));
    }
    let content = files[0]
        .get("content")
        .and_then(Value::as_str)
        .ok_or_else(|| "file entry missing string content".to_string())?;
    if content.trim().is_empty() {
        return Err("file content must not be empty".to_string());
    }

    Ok(result)
}

/// Validate and normalize the strong idea title used for skill-evolution commits.
fn validated_skill_evolve_title(result: &Value) -> Result<String, String> {
    let raw = result
        .get("strong_idea_title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if raw.is_empty() {
        return Err("missing non-empty strong_idea_title".to_string());
    }

    let forbidden = [
        "openai",
        "chatgpt",
        "gpt",
        "claude",
        "anthropic",
        "provider",
        "model",
        "tool",
        "tools",
        "infrastructure",
        "placeholder",
        "cycle",
        "run",
        "runs",
        "update",
        "updates",
        "updated",
        "updating",
        "commit",
        "script",
        "workflow",
        "process",
        "implementation",
        "automation",
    ];
    let raw_words = raw
        .split_whitespace()
        .map(|word| {
            word.trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '\'')
                .to_lowercase()
        })
        .collect::<Vec<_>>();
    if let Some(bad_word) = forbidden
        .iter()
        .find(|bad_word| raw_words.iter().any(|word| word == **bad_word))
    {
        return Err(format!(
            "strong_idea_title contains forbidden process/infrastructure word: {bad_word}"
        ));
    }

    let title = title_case_limited(raw, 12);
    if title.split_whitespace().count() < 3 {
        return Err(
            "strong_idea_title is too vague; expected at least three idea words".to_string(),
        );
    }
    Ok(title)
}

/// Persist the validated skill-evolution commit title for the shell harness.
fn write_skill_evolve_commit_title(title: &str) -> Result<(), String> {
    let path = Path::new("target/skill_evolve_commit_title");
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("failed to create {}: {e}", parent.display()))?;
    }
    fs::write(path, format!("{}\n", title.trim()))
        .map_err(|e| format!("failed to write {}: {e}", path.display()))
}

/// Write the validated skill mutation. The journal is appended by the harness.
fn write_skill_evolution_files(result: &Value) -> Result<Vec<String>, String> {
    let files = result
        .get("files")
        .and_then(Value::as_array)
        .ok_or_else(|| "missing files array".to_string())?;
    let entry = &files[0];
    let path = entry
        .get("path")
        .and_then(Value::as_str)
        .ok_or_else(|| "file entry missing string path".to_string())?;
    let content = entry
        .get("content")
        .and_then(Value::as_str)
        .ok_or_else(|| "file entry missing string content".to_string())?;

    fs::write(path, format!("{}\n", content.trim_end()))
        .map_err(|e| format!("failed to write {path}: {e}"))?;
    Ok(vec![path.to_string()])
}

/// Append a concise skill-evolution journal entry after a real mutation.
fn append_skill_journal(result: &Value, written: &[String]) -> Result<(), String> {
    let journal_path = Path::new("agent/skills/_journal.md");
    let old = fs::read_to_string(journal_path)
        .unwrap_or_else(|_| "# Skill Evolution Journal\n".to_string());
    let entry = format_skill_journal_entry(result, written);

    fs::write(journal_path, format!("{}{}", old.trim_end(), entry))
        .map_err(|e| format!("failed to write {}: {e}", journal_path.display()))
}

/// Format a meaningful skill-evolution journal entry without touching disk.
fn format_skill_journal_entry(result: &Value, written: &[String]) -> String {
    let title = title_case_limited(
        result
            .get("strong_idea_title")
            .and_then(Value::as_str)
            .unwrap_or("Skill Learns A Stronger Habit"),
        12,
    );
    let target = result
        .get("target_skill")
        .and_then(Value::as_str)
        .unwrap_or("unknown skill");
    let observed_gap = result
        .get("observed_gap")
        .and_then(Value::as_str)
        .unwrap_or("No observed gap was recorded.")
        .trim();
    let mutation_summary = result
        .get("mutation_summary")
        .and_then(Value::as_str)
        .unwrap_or("No mutation summary was recorded.")
        .trim();
    let journal_entry = result
        .get("journal_entry")
        .and_then(Value::as_str)
        .unwrap_or("A skill was improved, with uncertainty still to watch.")
        .trim();
    let written_list = written
        .iter()
        .map(|path| format!("- `{path}`"))
        .collect::<Vec<_>>()
        .join("\n");

    format!(
        "\n## {title}\n\nTarget: `{target}`\n\nObserved gap:\n{observed_gap}\n\nMutation applied:\n{mutation_summary}\n\nWhy it should help / remaining uncertainty:\n{journal_entry}\n\nFiles changed:\n{written_list}\n"
    )
}

/// Return whether a skill path is a single existing skill's primary SKILL.md file.
fn is_allowed_skill_target(path: &str) -> bool {
    if path.starts_with('/') || path.split('/').any(|part| part == "..") {
        return false;
    }
    let parts = path.split('/').collect::<Vec<_>>();
    parts.len() == 4
        && parts[0] == "agent"
        && parts[1] == "skills"
        && parts[2] != "skill-evolve"
        && !parts[2].is_empty()
        && parts[3] == "SKILL.md"
}

/// Return whether a model-proposed path is inside the narrow set of files the
/// autonomous loop is allowed to modify.
fn is_allowed_write_path(path: &str) -> bool {
    if path.starts_with('/') || path.split('/').any(|part| part == "..") {
        return false;
    }
    path.starts_with("book/") || path == "agent/memory/active_learnings.md"
}

/// Build the shared Day heading used by both the journal and the git commit.
fn format_day_title(day: &str, result: &Value) -> String {
    let raw = result
        .get("zettel_title")
        .and_then(Value::as_str)
        .or_else(|| result.get("summary").and_then(Value::as_str))
        .unwrap_or("Small Durable Book Improvement");
    let title = title_case_limited(raw, 15);
    format!("Day {day} : {title}")
}

/// Persist the commit subject for the shell harness without adding tracked files.
fn write_commit_title(title: &str) -> Result<(), String> {
    let path = Path::new("target/evolve_commit_title");
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("failed to create {}: {e}", parent.display()))?;
    }
    fs::write(path, format!("{}\n", title.trim()))
        .map_err(|e| format!("failed to write {}: {e}", path.display()))
}

/// Convert a model title into a compact English title-case sentence capped by words.
fn title_case_limited(raw: &str, max_words: usize) -> String {
    let banned = [
        "openai",
        "chatgpt",
        "gpt",
        "claude",
        "anthropic",
        "provider",
        "model",
    ];
    let words: Vec<String> = raw
        .split_whitespace()
        .filter_map(|word| {
            let trimmed = word
                .trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '\'')
                .trim_matches(':');
            let lower = trimmed.to_lowercase();
            if trimmed.is_empty() || banned.iter().any(|banned_word| lower.contains(banned_word)) {
                None
            } else {
                Some(title_case_word(trimmed))
            }
        })
        .take(max_words)
        .collect();

    if words.is_empty() {
        "Small Durable Book Improvement".to_string()
    } else {
        words.join(" ")
    }
}

fn title_case_word(word: &str) -> String {
    let mut chars = word.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + &chars.as_str().to_lowercase(),
        None => String::new(),
    }
}

/// Prepend the model's warm journal entry to `agent/journals/JOURNAL.md` and include
/// the list of files changed during this turn.
fn prepend_journal(
    _day: &str,
    day_title: &str,
    result: &Value,
    written: &[String],
) -> Result<(), String> {
    let journal_path = Path::new("agent/journals/JOURNAL.md");
    if let Some(parent) = journal_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("failed to create {}: {e}", parent.display()))?;
    }

    let old = fs::read_to_string(journal_path).unwrap_or_else(|_| "# Journal\n".to_string());
    let body = result
        .get("journal_entry")
        .and_then(Value::as_str)
        .or_else(|| result.get("summary").and_then(Value::as_str))
        .unwrap_or("J’ai fait une petite amélioration durable du livre, et je dois encore apprendre à mieux raconter ce que je ne sais pas.")
        .trim();
    let written_list = written
        .iter()
        .map(|path| format!("- `{path}`"))
        .collect::<Vec<_>>()
        .join("\n");
    let entry = format!("## {day_title}\n\n{body}\n\nFiles changed:\n{written_list}\n\n");

    let new_content = if let Some(rest) = old.strip_prefix("# Journal\n") {
        format!("# Journal\n\n{}{}", entry, rest.trim_start())
    } else {
        format!("# Journal\n\n{}{}", entry, old)
    };
    fs::write(journal_path, new_content)
        .map_err(|e| format!("failed to write {}: {e}", journal_path.display()))
}

/// Read a UTF-8 project file by relative path and cap it to a character budget
/// for prompt inclusion.
fn read_text(path: &str, max_chars: usize) -> Option<String> {
    read_path_limited(Path::new(path), max_chars)
}

/// Read a UTF-8 file from an explicit path and cap it to a character budget.
fn read_path_limited(path: &Path, max_chars: usize) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    Some(limit_chars(&text, max_chars))
}

/// Return at most `max_chars` Unicode scalar values and append a truncation
/// marker when content was longer.
fn limit_chars(text: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for (idx, ch) in text.chars().enumerate() {
        if idx >= max_chars {
            out.push_str("\n\n[truncated]");
            break;
        }
        out.push(ch);
    }
    out
}

/// Shorten arbitrary text for diagnostics without risking byte-index panics on
/// non-ASCII model output.
fn truncate_for_error(text: &str) -> String {
    limit_chars(text, 2_000)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestPathCleanup(&'static str);

    impl Drop for TestPathCleanup {
        fn drop(&mut self) {
            let _ = fs::remove_file(self.0);
        }
    }

    #[test]
    fn workflow_contract_declares_review_phase() {
        assert_eq!(current_project_phase().unwrap(), "review");
        assert!(CONTEXT_FILES.contains(&WORKFLOW_CONTRACT_PATH));
    }

    #[test]
    fn persistent_runner_workflows_do_not_reconfigure_tailscale() {
        for path in [
            ".github/workflows/evolve.yml",
            ".github/workflows/skill-evolve.yml",
        ] {
            let workflow = fs::read_to_string(path)
                .unwrap_or_else(|error| panic!("failed to read {path}: {error}"));
            assert!(
                !workflow.contains("tailscale/github-action@"),
                "{path} must reuse tulip's persistent Tailscale connection"
            );
            assert!(
                !workflow.contains("tailscale logout"),
                "{path} must never log the persistent tulip host out of Tailscale"
            );
        }
    }

    #[test]
    fn autonomous_writing_is_blocked_during_review() {
        let error = evolve().unwrap_err();
        assert!(error.contains("Autonomous writing is disabled"));
        assert!(error.contains("review"));
    }

    #[test]
    fn skill_evolution_is_blocked_during_review() {
        let error = skill_evolve().unwrap_err();
        assert!(error.contains("Skill evolution is disabled"));
        assert!(error.contains("review"));
    }

    #[test]
    fn current_progress_declares_explicit_review_intake() {
        let progress = current_progress();
        assert!(progress.contains("phase review"));
        assert!(progress.contains("demande précise"));
        assert!(next_session_file(&progress).is_none());
    }

    #[test]
    fn allows_only_book_and_active_memory_paths() {
        assert!(is_allowed_write_path("book/manuscript/chapters/01.md"));
        assert!(is_allowed_write_path("agent/memory/active_learnings.md"));
        assert!(!is_allowed_write_path("src/main.rs"));
        assert!(!is_allowed_write_path("../book/project/thesis.md"));
        assert!(!is_allowed_write_path("/tmp/book.md"));
    }

    #[test]
    fn extracts_response_output_text_blocks() {
        let response = json!({
            "output": [{
                "content": [{"type": "output_text", "text": "hello"}]
            }]
        });
        assert_eq!(extract_response_text(&response).as_deref(), Some("hello"));
    }

    #[test]
    fn builds_responses_url_from_openai_compatible_base_url() {
        assert_eq!(
            responses_url_from_base("https://host.tailnet.example/v1/"),
            "https://host.tailnet.example/v1/responses"
        );
    }

    #[test]
    fn parses_operating_mode_from_progress() {
        assert_eq!(
            parse_operating_mode_from_progress(
                "## Mode de travail courant\n\n- **Mode** : writing"
            ),
            OperatingMode::Writing
        );
        assert_eq!(
            parse_operating_mode_from_progress("- Mode: editing"),
            OperatingMode::Editing
        );
        assert_eq!(
            parse_operating_mode_from_progress("- Mode: planning"),
            OperatingMode::Planning
        );
        assert_eq!(
            parse_operating_mode_from_progress("- Mode: research"),
            OperatingMode::Research
        );
    }

    #[test]
    fn ignores_allowed_modes_line_when_parsing_operating_mode() {
        assert_eq!(
            parse_operating_mode_from_progress(
                "- **Modes autorisés** : writing, editing, planning, research\n- **Mode** : editing"
            ),
            OperatingMode::Editing
        );
    }

    #[test]
    fn defaults_unknown_or_missing_operating_mode_to_writing() {
        assert_eq!(
            parse_operating_mode_from_progress("## Priorités\n\n- écrire le chapitre 8"),
            OperatingMode::Writing
        );
        assert_eq!(
            parse_operating_mode_from_progress("- Mode: exploratory"),
            OperatingMode::Writing
        );
    }

    #[test]
    fn effective_mode_treats_editing_task_as_editing_even_if_mode_is_stale_writing() {
        let progress = "- **Mode** : writing\n\n**Next Session Task:** réviser légèrement la section finale de Ch1 pour couper 2–3 redondances | **File:** `book/manuscript/chapters/01-tout-reclame-notre-attention.md` | **Done when:** plus sobre";
        assert_eq!(
            effective_operating_mode(progress, ""),
            OperatingMode::Editing
        );
        assert!(effective_mode_override_guidance(progress, "").contains("requires `editing` now"));
        assert!(!progress_names_writing_task(progress));
    }

    #[test]
    fn effective_mode_pauses_after_three_same_chapter_writing_sessions() {
        let progress = "- **Mode** : writing\n\n**Next Session Task:** ajouter une section continue | **File:** `book/manuscript/chapters/01-tout-reclame-notre-attention.md` | **Done when:** done";
        let journal = "# Journal\n\n## Day 3 : Added Prose\n\nFiles changed:\n- `book/manuscript/chapters/01-tout-reclame-notre-attention.md`\n\n## Day 2 : Added Prose\n\nFiles changed:\n- `book/manuscript/chapters/01-tout-reclame-notre-attention.md`\n\n## Day 1 : Added Prose\n\nFiles changed:\n- `book/manuscript/chapters/01-tout-reclame-notre-attention.md`";
        assert_eq!(same_chapter_writing_streak(journal, progress), 3);
        assert_eq!(
            effective_operating_mode(progress, journal),
            OperatingMode::Planning
        );
    }

    #[test]
    fn effective_mode_returns_to_writing_when_editing_mode_has_writing_task() {
        let progress = "- **Mode** : editing\n\n**Next Session Task:** rédiger une première section substantielle | **File:** `book/manuscript/chapters/10-conclusion-habiter-a-nouveau-sa-vie.md` | **Done when:** dépasse 700 mots";
        assert_eq!(
            effective_operating_mode(progress, ""),
            OperatingMode::Writing
        );
        assert!(effective_mode_override_guidance(progress, "").contains("requires `writing` now"));
    }

    #[test]
    fn operating_mode_guidance_names_mode_and_research_rhythm() {
        let guidance = operating_mode_prompt_guidance(OperatingMode::Writing);
        assert!(guidance.contains("Mode: writing"));
        assert!(guidance.contains("80% writing"));
        assert!(guidance.contains("5% research"));
        assert!(guidance.contains("not the default behavior"));
    }

    #[test]
    fn rhythm_recommendation_defaults_to_writing_without_history() {
        assert_eq!(
            recommend_rhythm_mode(&[], "", &[]),
            RhythmRecommendation::Writing
        );
    }

    #[test]
    fn rhythm_recommendation_returns_writing_after_too_much_research() {
        let recent = vec![
            WorkSessionKind::Research,
            WorkSessionKind::Research,
            WorkSessionKind::Writing,
            WorkSessionKind::Writing,
        ];
        assert_eq!(
            recommend_rhythm_mode(&recent, "", &["Ch7 — verify".to_string()]),
            RhythmRecommendation::Writing
        );
    }

    #[test]
    fn rhythm_recommendation_does_not_pick_research_for_quota() {
        let recent = vec![
            WorkSessionKind::Writing,
            WorkSessionKind::Writing,
            WorkSessionKind::PlanningEditing,
        ];
        assert_eq!(
            recommend_rhythm_mode(&recent, "", &["Ch7 — verify".to_string()]),
            RhythmRecommendation::Writing
        );
    }

    #[test]
    fn rhythm_recommendation_suggests_editing_after_writing_streak_with_revision_task() {
        let recent = vec![
            WorkSessionKind::Writing,
            WorkSessionKind::Writing,
            WorkSessionKind::Writing,
            WorkSessionKind::Writing,
            WorkSessionKind::Writing,
        ];
        assert_eq!(
            recommend_rhythm_mode(&recent, "**Next Session Task:** réviser le chapitre 7", &[]),
            RhythmRecommendation::Editing
        );
    }

    #[test]
    fn rhythm_recommendation_suggests_planning_after_writing_streak_with_planning_task() {
        let recent = vec![
            WorkSessionKind::Writing,
            WorkSessionKind::Writing,
            WorkSessionKind::Writing,
            WorkSessionKind::Writing,
            WorkSessionKind::Writing,
        ];
        assert_eq!(
            recommend_rhythm_mode(
                &recent,
                "**Next Session Task:** réorganiser la structure du chapitre 8",
                &[]
            ),
            RhythmRecommendation::Planning
        );
    }

    #[test]
    fn source_gap_mentions_do_not_make_journal_section_research() {
        let section =
            "Day 9 : Drafted A Chapter\n\nI wrote a scene and left a source gap for later.";
        assert_eq!(classify_journal_section(section), WorkSessionKind::Writing);
    }

    #[test]
    fn rhythm_guidance_is_deterministic_and_no_random() {
        let journal = "# Journal\n\n## Day 3 : Drafted A Chapter\n\nI wrote a scene.\n\n## Day 2 : Reviewed The Outline\n\nI made an editorial review.\n\n## Day 1 : Verified A Source\n\nSearch log and PubMed source.";
        let first = operating_rhythm_prompt_guidance(journal, "", &[]);
        let second = operating_rhythm_prompt_guidance(journal, "", &[]);
        assert_eq!(first, second);
        assert!(first.contains("80% writing, 15% planning/editing, 5% research"));
        assert!(first.contains("no dice, no random choice"));
        assert!(first
            .contains("explicit Mode in `book/project/progress.md` remains the final override"));
    }

    #[test]
    fn strategy_writing_is_default_and_cannot_execute_research() {
        assert_eq!(
            parse_operating_mode_from_progress("## Progress\n\nNo explicit mode here."),
            OperatingMode::Writing
        );

        let research_result = json!({
            "research_requests": [{"tool": "pubmed", "query": "attention residue"}]
        });
        let active_item = vec!["Ch1 — verify attention residue".to_string()];
        let error =
            research_execution_required(OperatingMode::Writing, &active_item, &research_result)
                .unwrap_err();
        assert!(error.contains("only allowed in explicit research mode"));

        let writing_result = json!({
            "summary": "drafted a paragraph",
            "files": [{"path": "book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md", "content": "draft"}]
        });
        assert_eq!(
            research_execution_required(OperatingMode::Writing, &[], &writing_result),
            Ok(false)
        );
        assert!(is_allowed_write_path(
            "book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md"
        ));
    }

    #[test]
    fn strategy_editing_and_planning_can_plan_research_but_not_execute_it() {
        let research_result = json!({
            "research_requests": [{"tool": "crossref", "query": "technostress"}]
        });
        let active_item = vec!["Ch8 — verify technostress".to_string()];
        for mode in [OperatingMode::Editing, OperatingMode::Planning] {
            let error =
                research_execution_required(mode, &active_item, &research_result).unwrap_err();
            assert!(error.contains("only allowed in explicit research mode"));
        }

        let planning_result = json!({
            "summary": "scheduled a later research sprint",
            "files": [{
                "path": "book/project/progress.md",
                "content": "## Research backlog\n\n- [active] Ch8 — verify technostress"
            }]
        });
        assert_eq!(
            research_execution_required(OperatingMode::Planning, &[], &planning_result),
            Ok(false)
        );
        assert!(is_allowed_write_path("book/project/progress.md"));
    }

    #[test]
    fn strategy_research_requires_explicit_mode_and_exactly_one_active_backlog_item() {
        let result = json!({
            "research_requests": [{"tool": "pubmed", "query": "task interruption recovery"}]
        });
        let one_active = vec!["Ch7 — verify interruption recovery".to_string()];
        assert_eq!(
            research_execution_required(OperatingMode::Research, &one_active, &result),
            Ok(true)
        );

        let no_active =
            research_execution_required(OperatingMode::Research, &[], &result).unwrap_err();
        assert!(no_active.contains("exactly one active Research backlog item"));

        let too_many = research_execution_required(
            OperatingMode::Research,
            &[
                "Ch7 — verify interruption recovery".to_string(),
                "Ch8 — verify technostress".to_string(),
            ],
            &result,
        )
        .unwrap_err();
        assert!(too_many.contains("found 2 active items"));
    }

    #[test]
    fn strategy_research_budgets_and_verified_source_audit_are_enforced() {
        let too_many_requests = json!({
            "research_requests": [
                {"tool": "pubmed", "query": "one"},
                {"tool": "crossref", "query": "two"},
                {"tool": "semantic-scholar", "query": "three"},
                {"tool": "academic", "query": "four"}
            ]
        });
        assert!(execute_research_requests(&too_many_requests)
            .unwrap_err()
            .contains("1-3 entries per sprint"));

        let allowed_requests = json!({
            "research_requests": [
                {"tool": "pubmed", "query": "one"},
                {"tool": "crossref", "query": "two"},
                {"tool": "semantic-scholar", "query": "three"}
            ]
        });
        for request in allowed_requests
            .get("research_requests")
            .unwrap()
            .as_array()
            .unwrap()
        {
            assert!(research_command_from_request(request).is_ok());
        }

        let unaudited_verified = json!({
            "files": [{
                "path": "book/research/notes/strategy-unaudited.md",
                "content": "- Status: verified\n\nClaim prudent utilisable:\n- claim\n\nLimite explicite:\n- limit"
            }]
        });
        assert!(validate_research_sprint_output(&unaudited_verified)
            .unwrap_err()
            .contains("Search log"));

        let two_verified = json!({
            "files": [{
                "path": "book/research/notes/strategy-too-many.md",
                "content": "### 1) Source One\n\n- Citation: One. DOI: 10.9999/one\n- Status: verified\n\nClaim prudent utilisable:\n- claim\n\nLimite explicite:\n- limit\n\n---\n\n### 2) Source Two\n\n- Citation: Two. DOI: 10.9999/two\n- Status: verified\n\nClaim prudent utilisable:\n- claim\n\nLimite explicite:\n- limit\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py crossref 'query' --limit 3`"
            }]
        });
        assert!(validate_research_sprint_output(&two_verified)
            .unwrap_err()
            .contains("at most 1 new verified source"));
    }

    #[test]
    fn strategy_source_reuse_and_rhythm_prevent_research_by_default() {
        let existing_path = "book/research/notes/test-strategy-existing-source.md";
        let _cleanup = TestPathCleanup(existing_path);
        fs::write(
            existing_path,
            "### Source 1\n\n- Citation: Existing Strategy Source. DOI: 10.4242/reuse\n- Status: verified\n\nClaim prudent utilisable:\n- claim\n\nLimite explicite:\n- limit\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py crossref 'reuse' --limit 3`",
        )
        .unwrap();

        let duplicate = json!({
            "files": [{
                "path": "book/research/notes/test-strategy-duplicate-source.md",
                "content": "### Source 1\n\n- Citation: New Strategy Source. DOI: 10.4242/reuse\n- Status: verified\n\nClaim prudent utilisable:\n- claim\n\nLimite explicite:\n- limit\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py crossref 'reuse' --limit 3`"
            }]
        });
        assert!(validate_research_sprint_output(&duplicate)
            .unwrap_err()
            .contains("duplicates existing verified source"));

        let recent = vec![
            WorkSessionKind::Writing,
            WorkSessionKind::Writing,
            WorkSessionKind::PlanningEditing,
        ];
        assert_eq!(
            recommend_rhythm_mode(&recent, "", &["Ch7 — verify".to_string()]),
            RhythmRecommendation::Writing
        );
        let first = operating_rhythm_prompt_guidance(
            "# Journal\n\n## Day 1 : Drafted\n\nI wrote.",
            "",
            &[],
        );
        let second = operating_rhythm_prompt_guidance(
            "# Journal\n\n## Day 1 : Drafted\n\nI wrote.",
            "",
            &[],
        );
        assert_eq!(first, second);
        assert!(first.contains("no dice, no random choice"));
    }

    #[test]
    fn research_mode_guidance_requires_targeted_sprint() {
        let guidance = operating_mode_prompt_guidance(OperatingMode::Research);
        assert!(guidance.contains("Mode: research"));
        assert!(guidance.contains("targeted research sprint"));
        assert!(guidance.contains("explicit active research task"));
    }

    #[test]
    fn recommends_writing_after_research_by_default() {
        assert_eq!(
            recommend_next_mode(OperatingMode::Research, ""),
            RecommendedModeTransition::Writing
        );
        let guidance = mode_transition_prompt_guidance(
            OperatingMode::Research,
            &["Ch7 — verify source".to_string()],
            "",
        );
        assert!(guidance.contains("return to writing by default"));
        assert!(guidance.contains("Staying in research requires an explicit override"));
    }

    #[test]
    fn research_without_active_backlog_transitions_to_writing() {
        let guidance = mode_transition_prompt_guidance(OperatingMode::Research, &[], "");
        assert!(guidance.contains("Recommended next mode after this session: writing"));
        assert!(guidance.contains("No active research backlog item remains"));
    }

    #[test]
    fn planning_and_editing_transitions_are_deterministic() {
        assert!(progress_names_writing_task(
            "## Prochaine session recommandée\n\n**Next Session Task:** écrire le chapitre 8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md`"
        ));
        assert!(!progress_names_writing_task(
            "## Prochaine session recommandée\n\n**Next Session Task:** réviser le chapitre 8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md`"
        ));
        assert_eq!(
            recommend_next_mode(
                OperatingMode::Planning,
                "## Prochaine session recommandée\n\n**Next Session Task:** écrire le chapitre 8"
            ),
            RecommendedModeTransition::Writing
        );
        assert_eq!(
            recommend_next_mode(
                OperatingMode::Planning,
                "**Next Session Task:** réviser le chapitre 1"
            ),
            RecommendedModeTransition::Editing
        );
        assert_eq!(
            recommend_next_mode(
                OperatingMode::Editing,
                "**Next Session Task:** écrire une nouvelle ouverture"
            ),
            RecommendedModeTransition::Writing
        );
        assert_eq!(
            recommend_next_mode(
                OperatingMode::Editing,
                "**Next Session Task:** harmoniser la voix du chapitre 7"
            ),
            RecommendedModeTransition::Editing
        );
    }

    #[test]
    fn planning_with_writing_task_requires_mode_handoff_to_writing() {
        let progress = "**Next Session Task:** draft une section incarnée continue pour Ch4 | **File:** `book/manuscript/chapters/04-la-fatigue-invisible.md` | **Done when:** done";
        assert!(progress_names_writing_task(progress));
        assert_eq!(
            recommend_next_mode(OperatingMode::Planning, progress),
            RecommendedModeTransition::Writing
        );
        let guidance = mode_transition_prompt_guidance(OperatingMode::Planning, &[], progress);
        assert!(guidance.contains("Planning has already selected a drafting/writing task"));
        assert!(guidance.contains("change `Mode` to `writing`"));
    }

    #[test]
    fn mode_transition_guidance_never_enters_research_without_active_backlog() {
        let guidance = mode_transition_prompt_guidance(OperatingMode::Writing, &[], "");
        assert!(guidance.contains("Recommended next mode after this session: writing"));
        assert!(guidance.contains("Never transition into `research` unless"));
    }

    #[test]
    fn prompt_qualifies_research_request_shape_by_mode() {
        let prompt = build_prompt("1").unwrap();
        assert!(prompt.contains("If the current operating mode is `research`"));
        assert!(prompt.contains("If the current operating mode is not `research`, do not return the research request shape"));
        assert!(!prompt.contains("If the best next task requires external research, do not invent verification. Instead return a research request JSON shape"));
    }

    #[test]
    fn drafting_cadence_guidance_turns_writing_into_substantial_drafting() {
        let progress = r#"
## Mode de travail courant

- **Mode** : writing

**Next Session Task:** développer la section suivante du chapitre 8 sur la technologie comme climat de travail | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** le chapitre atteint ~1 400–1 600 mots.
"#;
        let guidance = drafting_cadence_prompt_guidance(OperatingMode::Writing, progress);
        assert!(guidance.contains("Writing mode is a drafting day"));
        assert!(guidance.contains("600-1,200 new words"));
        assert!(
            guidance.contains("book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md")
        );
        assert!(guidance.contains("Existing target file:"));
        assert!(guidance.contains("Required proposed file length:"));
        assert!(guidance.contains("satisfy the new-prose word target first"));
        assert!(guidance.contains("Do not spend the session polishing the introduction"));
    }

    #[test]
    fn drafting_cadence_extracts_next_session_file() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        assert_eq!(
            next_session_file(progress),
            Some("book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md".to_string())
        );
    }

    #[test]
    fn drafting_cadence_extracts_french_file_marker() {
        let progress = "**Next Session Task:** écrire Ch8 | **Fichier:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Fini quand:** done";
        assert_eq!(
            next_session_file(progress),
            Some("book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md".to_string())
        );
    }

    #[test]
    fn prompt_includes_drafting_cadence_section() {
        let prompt = build_prompt("1").unwrap();
        assert!(prompt.contains("# Drafting cadence guidance"));
        assert!(prompt
            .contains("In `writing` mode, treat the `Next Session Task` as a drafting contract"));
    }

    #[test]
    fn manuscript_map_lists_chapters_archives_notes_and_reviews() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        let map = build_manuscript_map(progress);
        assert!(map.contains("## Canonical chapters"));
        assert!(
            map.contains("book/manuscript/chapters/00-introduction-avant-meme-de-sortir-du-lit.md")
        );
        assert!(map.contains("book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md"));
        assert!(map.contains("CURRENT PRIORITY"));
        assert!(map.contains("## Historical non-canonical manuscript fragments"));
        assert!(map.contains(
            "book/archive/fragments-before-current-plan/attention-comme-refuge-menace.md"
        ));
        assert!(map.contains("## Research notes"));
        assert!(map.contains("book/research/notes/"));
        assert!(map.contains("## Editorial reviews"));
        assert!(map.contains("book/editorial/active/"));
        assert!(map.contains("## Priority file excerpt"));
    }

    #[test]
    fn active_editorial_reviews_context_includes_open_reviews() {
        let open_path = "book/editorial/active/000-a-test-open-editorial-review.md";
        let _cleanup = TestPathCleanup(open_path);
        fs::write(
            open_path,
            "---\nstatus: open\nscope: chapter-99\nreviewed_at: 2099-01-01\n---\n\n# Test Open Review\n\nUnique open feedback marker.",
        )
        .unwrap();

        let context = active_editorial_reviews_context(
            "**Next Session Task:** test | **File:** `book/manuscript/chapters/99-test.md`",
        );
        assert!(context.contains("book/editorial/active/000-a-test-open-editorial-review.md"));
        assert!(context.contains("Unique open feedback marker."));
    }

    #[test]
    fn active_editorial_reviews_context_includes_partially_addressed_reviews() {
        let partial_path =
            "book/editorial/active/000-b-test-partially-addressed-editorial-review.md";
        let _cleanup = TestPathCleanup(partial_path);
        fs::write(
            partial_path,
            "---\nstatus: partially_addressed\nscope: chapter-99\nreviewed_at: 2099-01-01\n---\n\n# Test Partial Review\n\nUnique partial feedback marker.",
        )
        .unwrap();

        let context = active_editorial_reviews_context(
            "**Next Session Task:** test | **File:** `book/manuscript/chapters/99-test.md`",
        );
        assert!(context
            .contains("book/editorial/active/000-b-test-partially-addressed-editorial-review.md"));
        assert!(context.contains("Unique partial feedback marker."));
    }

    #[test]
    fn active_editorial_reviews_context_excludes_addressed_reviews() {
        let addressed_path = "book/editorial/active/test-addressed-editorial-review.md";
        let _cleanup = TestPathCleanup(addressed_path);
        fs::write(
            addressed_path,
            "---\nstatus: addressed\nreviewed_at: 2099-01-01\n---\n\n# Test Addressed Review\n\nUnique addressed feedback marker.",
        )
        .unwrap();

        let context = active_editorial_reviews_context("");
        assert!(!context.contains("book/editorial/active/test-addressed-editorial-review.md"));
        assert!(!context.contains("Unique addressed feedback marker."));
    }

    #[test]
    fn active_editorial_reviews_context_excludes_archived_reviews() {
        let archived_path = "book/editorial/active/test-archived-editorial-review.md";
        let _cleanup = TestPathCleanup(archived_path);
        fs::write(
            archived_path,
            "---\nstatus: archived\nreviewed_at: 2099-01-01\n---\n\n# Test Archived Review\n\nUnique archived feedback marker.",
        )
        .unwrap();

        let context = active_editorial_reviews_context("");
        assert!(!context.contains("book/editorial/active/test-archived-editorial-review.md"));
        assert!(!context.contains("Unique archived feedback marker."));
    }

    #[test]
    fn target_review_scope_extracts_chapter_scope_from_progress() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        assert_eq!(target_review_scope(progress), Some("chapter-8".to_string()));
    }

    #[test]
    fn editorial_review_scope_rank_prioritizes_target_then_manuscript() {
        let target_review = "---\nstatus: open\nscope: chapter-8\n---\n\nTarget";
        let manuscript_review = "---\nstatus: open\nscope: manuscript\n---\n\nGlobal";
        let other_review = "---\nstatus: open\nscope: chapter-1\n---\n\nOther";

        assert_eq!(
            editorial_review_scope_rank(Some("chapter-8"), target_review),
            0
        );
        assert_eq!(
            editorial_review_scope_rank(Some("chapter-8"), manuscript_review),
            1
        );
        assert_eq!(
            editorial_review_scope_rank(Some("chapter-8"), other_review),
            2
        );
    }

    #[test]
    fn active_editorial_reviews_context_excludes_blocked_locked_reviews() {
        let blocked_path = "book/editorial/active/000-g-test-blocked-active-locked-review.md";
        let unblocked_path = "book/editorial/active/000-h-test-unblocked-active-locked-review.md";
        let _cleanup_blocked = TestPathCleanup(blocked_path);
        let _cleanup_unblocked = TestPathCleanup(unblocked_path);
        fs::write(
            blocked_path,
            "---\nstatus: open\napplication_locked: true\nscope: chapter-5\ntarget_file: book/manuscript/chapters/05-retrouver-du-silence.md\n---\n\nUnique blocked active locked marker.",
        )
        .unwrap();
        fs::write(
            unblocked_path,
            "---\nstatus: open\napplication_locked: true\nscope: chapter-6\ntarget_file: book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md\n---\n\nUnique unblocked active locked marker.",
        )
        .unwrap();
        let blocked =
            BTreeSet::from(["book/manuscript/chapters/05-retrouver-du-silence.md".to_string()]);

        let reviews = actionable_active_editorial_reviews(
            "Next Session Task: test | File: `book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md`",
            blocked,
        );
        let context = reviews.join("\n");

        assert!(!context.contains("Unique blocked active locked marker"));
        assert!(context.contains("Unique unblocked active locked marker"));
    }

    #[test]
    fn active_editorial_reviews_context_prioritizes_scoped_reviews() {
        let scoped_path = "book/editorial/active/000-c-test-scoped-chapter-8-review.md";
        let global_path = "book/editorial/active/000-d-test-global-manuscript-review.md";
        let _cleanup_scoped = TestPathCleanup(scoped_path);
        let _cleanup_global = TestPathCleanup(global_path);
        fs::write(
            scoped_path,
            "---\nstatus: open\nscope: chapter-8\nreviewed_at: 2099-01-01\n---\n\n# Scoped Review\n\nUnique scoped chapter eight marker.",
        )
        .unwrap();
        fs::write(
            global_path,
            "---\nstatus: open\nscope: manuscript\nreviewed_at: 2099-01-01\n---\n\n# Global Review\n\nUnique global manuscript marker.",
        )
        .unwrap();

        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        let context = active_editorial_reviews_context(progress);
        let scoped_index = context.find("Unique scoped chapter eight marker").unwrap();
        let global_index = context.find("Unique global manuscript marker").unwrap();
        assert!(scoped_index < global_index);
    }

    #[test]
    fn format_active_editorial_reviews_limits_injected_reviews() {
        let context = format_active_editorial_reviews(vec![
            "Unique active limit marker 0".to_string(),
            "Unique active limit marker 1".to_string(),
            "Unique active limit marker 2".to_string(),
            "Unique active limit marker 3".to_string(),
        ]);

        assert!(context.contains("Unique active limit marker 0"));
        assert!(context.contains("Unique active limit marker 1"));
        assert!(context.contains("Unique active limit marker 2"));
        assert!(!context.contains("Unique active limit marker 3"));
        assert!(context.contains("Additional active editorial reviews omitted: 1."));
    }

    #[test]
    fn prompt_includes_active_editorial_reviews_guidance() {
        let prompt = build_prompt("1").unwrap();
        assert!(prompt.contains("# Active editorial reviews"));
        assert!(prompt.contains("act on them when they are relevant to this session"));
        assert!(prompt.contains("Do not mark a review addressed merely because you read it"));
        assert!(prompt.contains("Update review frontmatter only when concrete work"));
        assert!(prompt.contains("status: partially_addressed"));
        assert!(prompt.contains("addressed_at"));
        assert!(prompt.contains("addressed_by"));
        assert!(prompt.contains("addressed_in"));
        assert!(prompt.contains("If meaningful feedback remains"));
    }

    #[test]
    fn infers_locked_application_target_from_review_body_path() {
        let review = "---\nstatus: open\napplication_locked: true\nscope: custom\n---\n\nOpen `book/manuscript/chapters/05-retrouver-du-silence.md` and apply this patch.";
        assert_eq!(
            infer_locked_application_target_path(review),
            Some("book/manuscript/chapters/05-retrouver-du-silence.md".to_string())
        );
    }

    #[test]
    fn infers_locked_application_target_from_french_scope() {
        let review = "---\nstatus: open\napplication_locked: true\nscope: Chapitre 6 — scène non numérique\n---\n\nPatch text.";
        assert_eq!(
            infer_locked_application_target_path(review),
            Some("book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md".to_string())
        );
    }

    #[test]
    fn locked_editorial_applications_context_includes_complete_target_chapter() {
        let locked_path = "book/editorial/active/000-e-test-locked-application.md";
        let _cleanup = TestPathCleanup(locked_path);
        fs::write(
            locked_path,
            "---\nstatus: open\napplication_locked: true\nscope: Chapitre 5 — test\n---\n\nUnique locked application marker.",
        )
        .unwrap();

        let context = locked_editorial_applications_context();
        assert!(
            context.contains("# Locked editorial applications ready for chapter PR")
                || context.contains("Unique locked application marker")
        );
        assert!(context.contains("book/editorial/active/000-e-test-locked-application.md"));
        assert!(context.contains(
            "Target canonical chapter: `book/manuscript/chapters/05-retrouver-du-silence.md`"
        ));
        assert!(context.contains("Complete current target chapter"));
        assert!(context.contains("# Chapitre 5"));
    }

    #[test]
    fn locked_editorial_applications_context_downgrades_blocked_targets() {
        let locked_path = "book/editorial/active/000-f-test-blocked-locked-application.md";
        let _cleanup = TestPathCleanup(locked_path);
        fs::write(
            locked_path,
            "---\nstatus: open\napplication_locked: true\ntarget_file: book/manuscript/chapters/05-retrouver-du-silence.md\n---\n\nUnique blocked locked marker.",
        )
        .unwrap();
        let blocked = BTreeSet::from([
            "book/manuscript/chapters/02-la-performance-est-devenue-une-ambiance.md".to_string(),
            "book/manuscript/chapters/05-retrouver-du-silence.md".to_string(),
        ]);

        let context = locked_editorial_applications_context_with_blocked(blocked);

        assert!(context.contains("blocked by open chapter PRs"));
        assert!(context.contains("Blocked locked application"));
        assert!(context.contains("book/editorial/active/000-f-test-blocked-locked-application.md"));
        assert!(context.contains("No actionable locked editorial applications remain"));
        assert!(!context.contains(
            "Target canonical chapter: `book/manuscript/chapters/05-retrouver-du-silence.md`"
        ));
        assert!(!context.contains("Complete current target chapter"));
    }

    #[test]
    fn prompt_includes_mature_manuscript_editing_rules() {
        let prompt = build_prompt("1").unwrap();
        assert!(prompt.contains("# Mature manuscript editing rules"));
        assert!(prompt.contains("Prioritize rhythm, readability"));
        assert!(prompt.contains("reader journey"));
        assert!(prompt.contains("PR/review workflow"));
        assert!(prompt.contains("do not silently rewrite substantial mature content on `main`"));
        assert!(prompt.contains("application_locked: true"));
        assert!(prompt.contains("Do not create another plan, review, proposal, handoff, map"));
        assert!(prompt.contains("workflow will automatically put that mature chapter edit"));
    }

    #[test]
    fn prompt_includes_manuscript_map_without_full_intro_context_file() {
        let progress = read_text("book/project/progress.md", 12_000).unwrap_or_default();
        let priority_file = next_session_file(&progress);
        let prompt = build_prompt("1").unwrap();
        assert!(prompt.contains("# Manuscript map"));
        assert!(prompt.contains("Priority file from Next Session Task"));
        assert!(prompt.contains("# Full priority target file"));

        if priority_file.as_deref().is_some_and(|file| {
            file.starts_with("book/manuscript/chapters/") && file.ends_with(".md")
        }) {
            assert!(prompt.contains("Complete current content of `book/manuscript/chapters/"));
            assert!(prompt.contains("return the complete updated file content"));
        } else {
            assert!(
                prompt.contains("No parseable priority file from `book/project/progress.md`.")
                    || prompt.contains("is not a canonical chapter")
            );
        }

        assert!(!CONTEXT_FILES
            .contains(&"book/manuscript/chapters/00-introduction-avant-meme-de-sortir-du-lit.md"));
    }

    #[test]
    fn priority_target_context_tolerates_non_drafting_tasks() {
        let planning_progress =
            "**Next Session Task:** préparer une passe transversale d'editing et sourcing";
        assert_eq!(
            priority_target_file_context(planning_progress),
            "No parseable priority file from `book/project/progress.md`."
        );

        let non_chapter_progress = "**Next Session Task:** auditer les compteurs | **File:** `book/project/progress.md` | **Done when:** done";
        assert_eq!(
            priority_target_file_context(non_chapter_progress),
            "Priority file `book/project/progress.md` is not a canonical chapter; use the normal project context."
        );
    }

    #[test]
    fn priority_target_context_includes_complete_chapter() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        let context = priority_target_file_context(progress);
        assert!(context.contains(
            "Complete current content of `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md`"
        ));
        assert!(context.contains("return the complete updated file content"));
        assert!(context.contains("# Chapitre 8"));
    }

    #[test]
    fn manuscript_map_truncates_priority_excerpt() {
        let text = "a".repeat(2_000);
        let truncated = truncate_chars(&text, 100);
        assert!(truncated.chars().count() < 120);
        assert!(truncated.ends_with("[…]"));
    }

    #[test]
    fn canonical_progress_target_rejects_review_only_output() {
        let progress = "**Next Session Task:** revise Ch6 directly | **File:** `book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md` | **Done when:** prose changed";
        let result = json!({
            "files": [{"path": "book/editorial/active/ch6-prose-patch.md", "content": "patch note"}]
        });

        let error = validate_canonical_progress_target(progress, &result).unwrap_err();

        assert!(error.contains("book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md"));
        assert!(error.contains("direct edit"));
        assert!(error.contains("do not create only a review"));
    }

    #[test]
    fn canonical_progress_target_accepts_direct_chapter_output() {
        let progress = "**Next Session Task:** revise Ch6 directly | **File:** `book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md` | **Done when:** prose changed";
        let result = json!({
            "files": [{"path": "book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md", "content": "chapter content"}]
        });

        assert!(validate_canonical_progress_target(progress, &result).is_ok());
    }

    #[test]
    fn canonical_progress_target_does_not_apply_to_non_chapter_targets() {
        let progress = "**Next Session Task:** update tracker | **File:** `book/project/release-readiness.md` | **Done when:** tracker changed";
        let result = json!({
            "files": [{"path": "book/editorial/active/ch6-prose-patch.md", "content": "patch note"}]
        });

        assert!(validate_canonical_progress_target(progress, &result).is_ok());
    }

    #[test]
    fn canonical_progress_target_retry_accepts_corrected_chapter_output() {
        let progress = "**Next Session Task:** revise Ch6 directly | **File:** `book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md` | **Done when:** prose changed";
        let first = json!({
            "files": [{"path": "book/editorial/active/ch6-prose-patch.md", "content": "patch note"}]
        });
        let corrected = json!({
            "files": [{"path": "book/manuscript/chapters/06-le-monde-va-vite-pas-nous.md", "content": "chapter content"}]
        });

        let result =
            validate_or_retry_canonical_progress_target(progress, "original prompt", first, |_| {
                Ok(corrected.to_string())
            })
            .unwrap();

        assert_eq!(result, corrected);
    }

    #[test]
    fn writing_cadence_requires_target_chapter_update() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        let result = json!({
            "files": [{"path": "book/project/progress.md", "content": "updated"}]
        });
        let error =
            validate_writing_cadence_output(OperatingMode::Writing, progress, &result).unwrap_err();
        assert!(error.contains("must update the Next Session Task chapter file"));
    }

    #[test]
    fn writing_cadence_rejects_micro_edits_to_target_chapter() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        let result = json!({
            "files": [{"path": "book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md", "content": "# Chapitre 8\n\nMicro retouche."}]
        });
        let error =
            validate_writing_cadence_output_detailed(OperatingMode::Writing, progress, &result)
                .unwrap_err();
        assert!(matches!(error, WritingCadenceError::TooShort(_)));
        assert!(error
            .to_string()
            .contains("must make substantial chapter progress"));
    }

    #[test]
    fn writing_cadence_correction_prompt_contains_exact_retry_contract() {
        let previous = json!({
            "summary": "drafted too little",
            "files": [{"path": "book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md", "content": "short"}]
        });
        let error = WritingCadenceTooShort {
            target_path: "book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md"
                .to_string(),
            existing_words: 929,
            proposed_words: 1218,
            minimum_total: 1329,
        };
        let prompt =
            build_writing_cadence_correction_prompt("ORIGINAL PROMPT", &previous, &error).unwrap();
        assert!(prompt.contains("ORIGINAL PROMPT"));
        assert!(prompt.contains(
            "Target file: `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md`"
        ));
        assert!(prompt.contains("Existing target file: ~929 words"));
        assert!(prompt.contains("Your proposed target file: ~1218 words"));
        assert!(prompt.contains("Required proposed file length: at least ~1329 words"));
        assert!(prompt.contains("Do not return `research_requests`"));
        assert!(prompt.contains("Do not add new `Status: verified` sources"));
        assert!(prompt.contains("Keep the same target file"));
    }

    #[test]
    fn writing_cadence_distinguishes_non_retryable_errors() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        let result = json!({
            "files": [{"path": "book/project/progress.md", "content": "updated"}]
        });
        let error =
            validate_writing_cadence_output_detailed(OperatingMode::Writing, progress, &result)
                .unwrap_err();
        assert!(matches!(error, WritingCadenceError::Other(_)));
    }

    #[test]
    fn writing_cadence_retry_accepts_second_substantial_output() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        let first = json!({
            "summary": "too short",
            "files": [{"path": "book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md", "content": "# Chapitre 8\n\nMicro retouche."}]
        });
        let corrected_content = format!("# Chapitre 8\n\n{}", "mot ".repeat(5_000));
        let corrected = json!({
            "summary": "expanded substantially",
            "files": [{"path": "book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md", "content": corrected_content}]
        })
        .to_string();
        let mut calls = 0;
        let result = validate_or_retry_writing_cadence_with_model(
            OperatingMode::Writing,
            progress,
            "ORIGINAL PROMPT",
            first,
            false,
            |prompt| {
                calls += 1;
                assert!(prompt.contains("Writing cadence correction required"));
                Ok(corrected.clone())
            },
        )
        .unwrap();
        assert_eq!(calls, 1);
        assert_eq!(
            result.get("summary").and_then(Value::as_str),
            Some("expanded substantially")
        );
    }

    #[test]
    fn writing_cadence_retry_fails_when_second_output_is_still_short() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        let first = json!({
            "summary": "too short",
            "files": [{"path": "book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md", "content": "# Chapitre 8\n\nMicro retouche."}]
        });
        let still_short = json!({
            "summary": "still too short",
            "files": [{"path": "book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md", "content": "# Chapitre 8\n\nEncore trop court."}]
        })
        .to_string();
        let mut calls = 0;
        let error = validate_or_retry_writing_cadence_with_model(
            OperatingMode::Writing,
            progress,
            "ORIGINAL PROMPT",
            first,
            false,
            |_| {
                calls += 1;
                Ok(still_short.clone())
            },
        )
        .unwrap_err();
        assert_eq!(calls, 1);
        assert!(error.contains("writing cadence correction was still too short after one retry"));
        assert!(error.contains("must make substantial chapter progress"));
    }

    #[test]
    fn writing_cadence_retry_does_not_run_for_non_cadence_errors() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        let result = json!({
            "files": [{"path": "book/project/progress.md", "content": "updated"}]
        });
        let mut calls = 0;
        let error = validate_or_retry_writing_cadence_with_model(
            OperatingMode::Writing,
            progress,
            "ORIGINAL PROMPT",
            result,
            false,
            |_| {
                calls += 1;
                Ok("{}".to_string())
            },
        )
        .unwrap_err();
        assert_eq!(calls, 0);
        assert!(error.contains("must update the Next Session Task chapter file"));
    }

    #[test]
    fn writing_cadence_retry_does_not_run_outside_writing_mode() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        for mode in [
            OperatingMode::Research,
            OperatingMode::Editing,
            OperatingMode::Planning,
        ] {
            let mut calls = 0;
            let result = validate_or_retry_writing_cadence_with_model(
                mode,
                progress,
                "ORIGINAL PROMPT",
                json!({"files": []}),
                false,
                |_| {
                    calls += 1;
                    Ok("{}".to_string())
                },
            )
            .unwrap();
            assert_eq!(calls, 0);
            assert_eq!(result, json!({"files": []}));
        }
    }

    #[test]
    fn writing_cadence_accepts_substantial_target_chapter_progress() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        let content = format!("# Chapitre 8\n\n{}", "mot ".repeat(5_000));
        let result = json!({
            "files": [{"path": "book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md", "content": content}]
        });
        assert!(validate_writing_cadence_output(OperatingMode::Writing, progress, &result).is_ok());
    }

    #[test]
    fn writing_cadence_does_not_apply_to_research_mode() {
        let progress = "**Next Session Task:** écrire Ch8 | **File:** `book/manuscript/chapters/08-technologie-outil-ou-climat-mental.md` | **Done when:** done";
        let result = json!({"files": []});
        assert!(
            validate_writing_cadence_output(OperatingMode::Research, progress, &result).is_ok()
        );
    }

    #[test]
    fn detects_active_research_backlog_items() {
        let progress = r#"
## Priorities

- [active] outside backlog should not count

## Research backlog

- [todo] Ch1 — later
- [active] Ch7 — verify interruption recovery cost — expected: one verified source
- [blocked] Ch8 — waiting

## Tableau de progression

- [active] outside after section should not count
"#;
        assert_eq!(
            active_research_backlog_items(progress),
            vec!["Ch7 — verify interruption recovery cost — expected: one verified source"]
        );
    }

    #[test]
    fn detects_empty_research_backlog() {
        assert!(
            active_research_backlog_items("## Research backlog\n\n- [todo] Ch1 — later").is_empty()
        );
        assert!(
            active_research_backlog_items("## No backlog\n\n- [active] Ch1 — later").is_empty()
        );
    }

    #[test]
    fn research_backlog_guidance_requires_one_item_per_sprint() {
        let guidance = research_backlog_prompt_guidance(
            "## Research backlog\n\n- [active] Ch7 — verify one interruption source",
        );
        assert!(guidance.contains("Ch7 — verify one interruption source"));
        assert!(guidance.contains("treat exactly one active item per sprint"));
        assert!(guidance.contains("update `book/project/progress.md`"));
    }

    #[test]
    fn research_backlog_guidance_blocks_vague_research_without_active_item() {
        let guidance =
            research_backlog_prompt_guidance("## Research backlog\n\n- [todo] Ch8 — later");
        assert!(guidance.contains("No active Research backlog item"));
        assert!(guidance.contains("Do not start vague external research"));
    }

    #[test]
    fn prompt_includes_research_backlog_discipline() {
        let prompt = build_prompt("1").unwrap();
        assert!(prompt.contains("# Research backlog discipline"));
        assert!(prompt.contains("treat exactly one active Research backlog item per sprint"));
        assert!(prompt.contains("update `book/project/progress.md` afterward"));
    }

    #[test]
    fn prompt_includes_existing_source_reuse_guidance() {
        let prompt = build_prompt("1").unwrap();
        assert!(prompt.contains("# Existing source reuse"));
        assert!(prompt.contains("Existing verified sources to check before searching"));
        assert!(prompt.contains("instead of creating a duplicate source note"));
    }

    #[test]
    fn extracts_only_doi_shaped_tokens() {
        assert_eq!(
            extract_doi("DOI: 10.1234/abc."),
            Some("10.1234/abc".to_string())
        );
        assert_eq!(extract_doi("This has number 10.1234 but no slash"), None);
    }

    #[test]
    fn indexes_existing_verified_source_fingerprints() {
        let path = "book/research/notes/test-source-index.md";
        fs::write(
            path,
            "### Source 1\n\n- Citation: Test Author. *Indexed Source*. DOI: 10.1234/indexed\n- Status: verified\n\n### Claim prudent utilisable\n\nClaim.\n\n### Limite explicite\n\nLimit.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py crossref 'indexed' --limit 3`",
        )
        .unwrap();
        let sources = existing_verified_source_fingerprints();
        assert!(sources.iter().any(|source| {
            source.path == path
                && source.doi.as_deref() == Some("10.1234/indexed")
                && source
                    .citation
                    .as_deref()
                    .unwrap_or_default()
                    .contains("indexed source")
        }));
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn rejects_duplicate_existing_verified_doi() {
        let existing_path = "book/research/notes/test-existing-duplicate-source.md";
        fs::write(
            existing_path,
            "### Source 1\n\n- Citation: Existing Author. *Existing*. DOI: 10.1234/duplicate\n- Status: verified\n\n### Claim prudent utilisable\n\nClaim.\n\n### Limite explicite\n\nLimit.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py crossref 'existing' --limit 3`",
        )
        .unwrap();
        let result = json!({
            "files": [{
                "path": "book/research/notes/test-new-duplicate-source.md",
                "content": "### Source 1\n\n- Citation: New Author. *New*. DOI: 10.1234/duplicate\n- Status: verified\n\n### Claim prudent utilisable\n\nClaim.\n\n### Limite explicite\n\nLimit.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py crossref 'new' --limit 3`"
            }]
        });
        let error = validate_research_sprint_output(&result).unwrap_err();
        assert!(error.contains("duplicates existing verified source"));
        fs::remove_file(existing_path).unwrap();
    }

    #[test]
    fn rejects_duplicate_verified_citation_within_proposed_file() {
        let result = json!({
            "files": [{
                "path": "book/research/notes/test-proposed-duplicate-source.md",
                "content": "### Source 1\n\n- Citation: Same Author. *Same*.\n- Status: verified\n\n### Claim prudent utilisable\n\nClaim.\n\n### Limite explicite\n\nLimit.\n\n---\n\n### Source 2\n\n- Citation: Same Author. *Same*.\n- Status: verified\n\n### Claim prudent utilisable\n\nClaim.\n\n### Limite explicite\n\nLimit.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py crossref 'same' --limit 3`"
            }]
        });
        let error = validate_research_sprint_output(&result).unwrap_err();
        assert!(error.contains("duplicate verified citation"));
    }

    #[test]
    fn rejects_research_requests_outside_research_mode() {
        let result = json!({
            "research_requests": [{"tool": "pubmed", "query": "interruptions cognitive load"}]
        });

        for mode in [
            OperatingMode::Writing,
            OperatingMode::Editing,
            OperatingMode::Planning,
        ] {
            let error = validate_research_requests_allowed(
                mode,
                &["Ch7 — verify source".to_string()],
                &result,
            )
            .unwrap_err();
            assert!(error.contains("only allowed in explicit research mode"));
            assert!(error.contains(&format!("current mode is {mode}")));
        }
    }

    #[test]
    fn allows_research_requests_in_research_mode() {
        let result = json!({
            "research_requests": [{"tool": "pubmed", "query": "interruptions cognitive load"}]
        });
        let active_items = vec!["Ch7 — verify source".to_string()];
        assert!(validate_research_requests_allowed(
            OperatingMode::Research,
            &active_items,
            &result
        )
        .is_ok());
        assert_eq!(
            research_execution_required(OperatingMode::Research, &active_items, &result),
            Ok(true)
        );
    }

    #[test]
    fn research_execution_decision_fails_before_commands_outside_research_mode() {
        let result = json!({
            "research_requests": [{"tool": "pubmed", "query": "interruptions cognitive load"}]
        });
        let active_items = vec!["Ch7 — verify source".to_string()];
        let error = research_execution_required(OperatingMode::Writing, &active_items, &result)
            .unwrap_err();
        assert!(error.contains("only allowed in explicit research mode"));
    }

    #[test]
    fn rejects_research_requests_without_exactly_one_active_backlog_item() {
        let result = json!({
            "research_requests": [{"tool": "pubmed", "query": "interruptions cognitive load"}]
        });

        let no_active =
            research_execution_required(OperatingMode::Research, &[], &result).unwrap_err();
        assert!(no_active.contains("require exactly one active Research backlog item"));

        let too_many = research_execution_required(
            OperatingMode::Research,
            &["Ch1 — source".to_string(), "Ch7 — source".to_string()],
            &result,
        )
        .unwrap_err();
        assert!(too_many.contains("found 2 active items"));
    }

    #[test]
    fn allows_direct_writing_results_in_non_research_modes() {
        let result = json!({
            "summary": "drafted one paragraph",
            "files": [{"path": "book/manuscript/chapters/07.md", "content": "text"}]
        });
        assert!(validate_research_requests_allowed(OperatingMode::Writing, &[], &result).is_ok());
        assert_eq!(
            research_execution_required(OperatingMode::Writing, &[], &result),
            Ok(false)
        );
    }

    #[test]
    fn builds_allowed_pubmed_research_command() {
        let request = json!({"tool": "pubmed", "query": "chronic stress fatigue", "limit": 5});
        let command = research_command_from_request(&request).unwrap();
        assert_eq!(command.tool, "pubmed");
        assert_eq!(
            command.args,
            vec!["pubmed", "chronic stress fatigue", "--limit", "5"]
        );
    }

    #[test]
    fn rejects_more_than_three_research_requests_per_sprint() {
        let result = json!({
            "research_requests": [
                {"tool": "pubmed", "query": "one"},
                {"tool": "crossref", "query": "two"},
                {"tool": "semantic-scholar", "query": "three"},
                {"tool": "academic", "query": "four"}
            ]
        });
        let error = execute_research_requests(&result).unwrap_err();
        assert!(error.contains("1-3 entries per sprint"));
    }

    #[test]
    fn allows_three_research_requests_per_sprint() {
        let result = json!({
            "research_requests": [
                {"tool": "pubmed", "query": "one"},
                {"tool": "crossref", "query": "two"},
                {"tool": "semantic-scholar", "query": "three"}
            ]
        });
        let requests = result.get("research_requests").unwrap().as_array().unwrap();
        assert_eq!(requests.len(), MAX_RESEARCH_REQUESTS_PER_SPRINT);
        for request in requests {
            assert!(research_command_from_request(request).is_ok());
        }
    }

    #[test]
    fn builds_allowed_arxiv_research_command_with_max_flag() {
        let request = json!({"tool": "arxiv", "query": "technostress", "limit": 3});
        let command = research_command_from_request(&request).unwrap();
        assert_eq!(command.args, vec!["arxiv", "technostress", "--max", "3"]);
    }

    #[test]
    fn accepts_common_research_tool_aliases() {
        let request = json!({"tool": "semantic_scholar", "query": "attention residue", "limit": 2});
        let command = research_command_from_request(&request).unwrap();
        assert_eq!(command.tool, "semantic-scholar");
        assert_eq!(command.args[0], "semantic-scholar");
    }

    #[test]
    fn rejects_disallowed_research_tool() {
        let request = json!({"tool": "bash", "query": "echo unsafe", "limit": 1});
        assert!(research_command_from_request(&request).is_err());
    }

    #[test]
    fn rejects_non_http_extract_urls() {
        let request = json!({"tool": "extract", "urls": ["file:///etc/passwd"]});
        assert!(research_command_from_request(&request).is_err());
    }

    #[test]
    fn detects_research_requests() {
        assert!(has_research_requests(
            &json!({"research_requests": [{"tool": "pubmed", "query": "stress"}]})
        ));
        assert!(!has_research_requests(&json!({"files": []})));
    }

    #[test]
    fn formats_research_logs_with_commands() {
        let logs = vec![ResearchLogEntry {
            tool: "pubmed".to_string(),
            command: vec![
                "python3".to_string(),
                "scripts/search_tools.py".to_string(),
                "pubmed".to_string(),
                "stress fatigue".to_string(),
            ],
            stdout: "{\"ok\":true}".to_string(),
            stderr: String::new(),
            success: true,
        }];
        let text = format_research_logs(&logs);
        assert!(text.contains("Result 1"));
        assert!(text.contains("python3 scripts/search_tools.py pubmed 'stress fatigue'"));
        assert!(text.contains("{\"ok\":true}"));
    }

    #[test]
    fn detects_verified_source_claims_in_research_notes() {
        let result = json!({
            "files": [{
                "path": "book/research/notes/source.md",
                "content": "- **Status**: **verified**\n- Citation: Example"
            }]
        });
        assert!(result_claims_verified_sources(&result));
    }

    #[test]
    fn accepts_one_new_verified_source_with_audit_fields() {
        let result = json!({
            "files": [{
                "path": "book/research/notes/new-budget-source.md",
                "content": "# Source\n\n- **Status**: **verified**\n\n### Claim prudent utilisable\n\nA bounded claim.\n\n### Limite explicite\n\nA bounded limitation.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py pubmed 'query' --limit 3`"
            }]
        });
        assert!(validate_research_sprint_output(&result).is_ok());
    }

    #[test]
    fn rejects_multiple_new_verified_sources_in_one_sprint() {
        let result = json!({
            "files": [{
                "path": "book/research/notes/new-budget-source.md",
                "content": "### 1) Source One\n\n- Citation: One\n- Status: verified\n\nClaim prudent utilisable:\n- A bounded claim.\n\nLimite explicite:\n- A bounded limitation.\n\n---\n\n### 2) Source Two\n\n- Citation: Two\n- Status: verified\n\nClaim prudent utilisable:\n- A bounded claim.\n\nLimite explicite:\n- A bounded limitation.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py pubmed 'query' --limit 3`"
            }]
        });
        let error = validate_research_sprint_output(&result).unwrap_err();
        assert!(error.contains("at most 1 new verified source"));
    }

    #[test]
    fn rejects_new_verified_source_without_search_log() {
        let result = json!({
            "files": [{
                "path": "book/research/notes/new-budget-source.md",
                "content": "- Status: verified\n\n### Claim prudent utilisable\n\nA bounded claim.\n\n### Limite explicite\n\nA bounded limitation."
            }]
        });
        let error = validate_research_sprint_output(&result).unwrap_err();
        assert!(error.contains("Search log"));
    }

    #[test]
    fn rejects_new_verified_source_without_claim_or_limit() {
        let without_claim = json!({
            "files": [{
                "path": "book/research/notes/new-budget-source.md",
                "content": "- Status: verified\n\n### Limite explicite\n\nA bounded limitation.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py pubmed 'query' --limit 3`"
            }]
        });
        assert!(validate_research_sprint_output(&without_claim)
            .unwrap_err()
            .contains("cautious usable claim"));

        let without_limit = json!({
            "files": [{
                "path": "book/research/notes/new-budget-source.md",
                "content": "- Status: verified\n\n### Claim prudent utilisable\n\nA bounded claim.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py pubmed 'query' --limit 3`"
            }]
        });
        assert!(validate_research_sprint_output(&without_limit)
            .unwrap_err()
            .contains("explicit limitation"));
    }

    #[test]
    fn existing_verified_sources_do_not_count_as_new() {
        let path = "book/research/notes/test-existing-verified-budget.md";
        let content = "### Source 1\n\n- Citation: Existing Source\n- Status: verified\n\n### Claim prudent utilisable\n\nA bounded claim.\n\n### Limite explicite\n\nA bounded limitation.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py pubmed 'query' --limit 3`";
        fs::write(path, content).unwrap();
        let result = json!({
            "files": [{"path": path, "content": content}]
        });
        assert!(validate_research_sprint_output(&result).is_ok());
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn rejects_degraded_existing_verified_source_file() {
        let path = "book/research/notes/test-degraded-verified-budget.md";
        let existing = "### Source 1\n\n- Citation: Existing Source\n- Status: verified\n\n### Claim prudent utilisable\n\nA bounded claim.\n\n### Limite explicite\n\nA bounded limitation.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py pubmed 'query' --limit 3`";
        fs::write(path, existing).unwrap();

        let removed_audit = json!({
            "files": [{
                "path": path,
                "content": "### Source 1\n\n- Citation: Existing Source\n- Status: verified\n\n### Claim prudent utilisable\n\nA bounded claim.\n\n### Limites explicites\n\nA bounded limitation."
            }]
        });
        let error = validate_research_sprint_output(&removed_audit).unwrap_err();
        assert!(error.contains("Search log"));

        let replaced_existing = json!({
            "files": [{
                "path": path,
                "content": "### Source 1\n\n- Citation: Different Source\n- Status: verified\n\n### Claim prudent utilisable\n\nA bounded claim.\n\n### Limites explicites\n\nA bounded limitation.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py pubmed 'query' --limit 3`"
            }]
        });
        let error = validate_research_sprint_output(&replaced_existing).unwrap_err();
        assert!(error.contains("preserve existing verified citation"));

        let removed_verified_marker = json!({
            "files": [{
                "path": path,
                "content": "### Source 1\n\n- Citation: Existing Source\n- Status: lead\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py pubmed 'query' --limit 3`"
            }]
        });
        let error = validate_research_sprint_output(&removed_verified_marker).unwrap_err();
        assert!(error.contains("must not remove existing verified source markers"));
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn accepts_plural_explicit_limit_heading() {
        let result = json!({
            "files": [{
                "path": "book/research/notes/new-budget-source.md",
                "content": "### Source 1\n\n- Citation: One\n- Status: verified\n\nClaim prudent utilisable:\n- A bounded claim.\n\nLimites explicites:\n- A bounded limitation.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py pubmed 'query' --limit 3`"
            }]
        });
        assert!(validate_research_sprint_output(&result).is_ok());
    }

    #[test]
    fn verified_source_blocks_require_claim_and_limit_per_source() {
        let result = json!({
            "files": [{
                "path": "book/research/notes/new-budget-source.md",
                "content": "### Source 1\n\n- Citation: One\n- Status: verified\n\n### Claim prudent utilisable\n\nA bounded claim.\n\n### Limite explicite\n\nA bounded limitation.\n\n---\n\n### Source 2\n\n- Citation: Two\n- Status: verified\n\n### Claim prudent utilisable\n\nA bounded claim.\n\n## Search log\n\n- Command: `python3 scripts/search_tools.py pubmed 'query' --limit 3`"
            }]
        });
        let error = validate_research_sprint_output(&result).unwrap_err();
        assert!(error.contains("explicit limitation"));
    }

    #[test]
    fn ignores_verified_words_outside_research_files() {
        let result = json!({
            "files": [{
                "path": "book/manuscript/chapters/01.md",
                "content": "This passage says a source was verified elsewhere."
            }]
        });
        assert!(!result_claims_verified_sources(&result));
    }

    #[test]
    fn formats_day_title_as_a_strong_idea() {
        let result = json!({
            "zettel_title": "a gentler map for readers who are tired and searching for orientation beyond speed"
        });
        let title = format_day_title("7", &result);
        assert_eq!(
            title,
            "Day 7 : A Gentler Map For Readers Who Are Tired And Searching For Orientation Beyond Speed"
        );
        assert!(title.split(':').nth(1).unwrap().split_whitespace().count() <= 15);
    }

    #[test]
    fn allows_only_single_skill_targets() {
        assert!(is_allowed_skill_target("agent/skills/communicate/SKILL.md"));
        assert!(!is_allowed_skill_target(
            "agent/skills/communicate/notes.md"
        ));
        assert!(!is_allowed_skill_target(
            "agent/skills/skill-evolve/SKILL.md"
        ));
        assert!(!is_allowed_skill_target("agent/skills/a/b/SKILL.md"));
        assert!(!is_allowed_skill_target(
            "../agent/skills/communicate/SKILL.md"
        ));
    }

    #[test]
    fn collects_skills_from_agent_directory() {
        let skills = collect_skills().expect("agent skills should be readable");
        assert!(skills.contains("## book-planning"));
    }

    #[test]
    fn rejects_skill_mutations_touching_multiple_skills() {
        let result = json!({
            "target_skill": "agent/skills/communicate/SKILL.md",
            "observed_gap": "The skill does not force concrete audience-facing summaries.",
            "mutation_summary": "The skill now asks for concrete reader-facing summaries.",
            "strong_idea_title": "Concrete Summaries Face The Reader",
            "journal_entry": "I tightened the skill around reader-facing summaries while keeping the change narrow.",
            "files": [
                {"path": "agent/skills/communicate/SKILL.md", "content": "updated"},
                {"path": "agent/skills/book-research/SKILL.md", "content": "updated"}
            ]
        });
        assert!(validate_skill_evolution_result(result).is_err());
    }

    #[test]
    fn rejects_skill_mutations_outside_target_skill() {
        let result = json!({
            "target_skill": "agent/skills/communicate/SKILL.md",
            "observed_gap": "The skill does not force concrete audience-facing summaries.",
            "mutation_summary": "The skill now asks for concrete reader-facing summaries.",
            "strong_idea_title": "Concrete Summaries Face The Reader",
            "journal_entry": "I tightened the skill around reader-facing summaries while keeping the change narrow.",
            "files": [
                {"path": "README.md", "content": "updated"}
            ]
        });
        assert!(validate_skill_evolution_result(result).is_err());
    }

    #[test]
    fn formats_meaningful_skill_journal_entries() {
        let result = json!({
            "target_skill": "agent/skills/communicate/SKILL.md",
            "observed_gap": "The skill did not require summaries to name the reader-facing consequence.",
            "mutation_summary": "The skill now asks every summary to state the reader-facing consequence.",
            "strong_idea_title": "Summaries Name The Reader Consequence",
            "journal_entry": "I made the summary habit more concrete, though the next risk is making every note too formulaic.",
            "files": [
                {"path": "agent/skills/communicate/SKILL.md", "content": "updated"}
            ]
        });
        let entry =
            format_skill_journal_entry(&result, &["agent/skills/communicate/SKILL.md".to_string()]);

        assert!(entry.contains("## Summaries Name The Reader Consequence"));
        assert!(entry.contains("Target: `agent/skills/communicate/SKILL.md`"));
        assert!(entry.contains("Observed gap:"));
        assert!(entry.contains("reader-facing consequence"));
        assert!(entry.contains("Mutation applied:"));
        assert!(entry.contains("Why it should help / remaining uncertainty:"));
        assert!(entry.contains("too formulaic"));
        assert!(entry.contains("- `agent/skills/communicate/SKILL.md`"));
        assert!(!entry.contains("Cycle placeholder"));
    }

    #[test]
    fn validates_skill_evolve_commit_titles_as_strong_ideas() {
        let result = json!({
            "strong_idea_title": "summaries name the reader consequence"
        });
        assert_eq!(
            validated_skill_evolve_title(&result).as_deref(),
            Ok("Summaries Name The Reader Consequence")
        );
    }

    #[test]
    fn rejects_skill_evolve_commit_titles_with_process_words() {
        for title in [
            "placeholder cycle",
            "update research skill",
            "workflow improves journal",
            "provider tunes summary habit",
        ] {
            let result = json!({ "strong_idea_title": title });
            assert!(
                validated_skill_evolve_title(&result).is_err(),
                "title should be rejected: {title}"
            );
        }
    }

    #[test]
    fn rejects_skill_evolve_commit_titles_that_are_too_vague() {
        let result = json!({ "strong_idea_title": "clarity" });
        assert!(validated_skill_evolve_title(&result).is_err());
    }
}
