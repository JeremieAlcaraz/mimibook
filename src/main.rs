//! Minimal CLI body for Book Sprout.
//!
//! This binary is the durable agent entrypoint used by the GitHub Actions loop.
//! Its first responsibility is intentionally narrow: run one safe book-evolution
//! turn, ask the configured model for a structured JSON change, apply only
//! approved book/memory writes, and prepend a journal entry. Future small tools
//! such as web search, arXiv lookup, source capture, and editorial review can
//! grow from this file or be split into modules as they become real.

use serde_json::{json, Value};
use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const DEFAULT_MODEL: &str = "gpt-5.3-codex";
const CONTEXT_FILES: &[&str] = &[
    "IDENTITY.md",
    "PERSONALITY.md",
    "book/thesis.md",
    "book/outline.md",
    "book/bibliography.md",
    "book/writing-principles.md",
    "book/chapters/01-introduction.md",
    "memory/active_learnings.md",
    "journals/JOURNAL.md",
];

/// Dispatch CLI arguments to the requested command and convert errors into a
/// non-zero process exit code for scripts and GitHub Actions.
fn main() {
    let args: Vec<String> = env::args().collect();
    let result = match args.get(1).map(String::as_str) {
        Some("evolve") => evolve(),
        Some("help") | Some("--help") | Some("-h") => {
            print_help();
            Ok(())
        }
        Some(other) => Err(format!(
            "unknown command: {other}\n\nRun `book-sprout help`."
        )),
        None => {
            println!(
                "book-sprout autonomous writing agent — day {}",
                option_env!("DAY_COUNT").unwrap_or("0")
            );
            println!("Run `book-sprout evolve` to execute one book evolution turn.");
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
    println!("  evolve   Run one constrained provider-powered book evolution turn");
    println!("  help     Show this help");
}

/// Run one autonomous book-evolution turn from prompt construction to model
/// call, safe file writes, journal update, and terminal summary.
fn evolve() -> Result<(), String> {
    let day = read_text("DAY_COUNT", 100).unwrap_or_else(|| "0".to_string());
    let day = day.trim();
    let prompt = build_prompt(day)?;
    let raw = call_model(&prompt)?;
    let result = parse_model_json(&raw)?;
    let written = write_model_files(&result)?;
    let day_title = format_day_title(day, &result);
    write_commit_title(&day_title)?;
    prepend_journal(day, &day_title, &result, &written)?;

    println!(
        "Provider: {}",
        env::var("MODEL_PROVIDER").unwrap_or_else(|_| "openai".to_string())
    );
    println!("Model: {}", model_name());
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

/// Build the full model prompt from durable project context, active skills, and
/// the strict JSON/write-scope contract the model must follow.
fn build_prompt(day: &str) -> Result<String, String> {
    let mut context = String::new();
    for path in CONTEXT_FILES {
        context.push_str("## ");
        context.push_str(path);
        context.push_str("\n\n");
        context.push_str(&read_text(path, 12_000).unwrap_or_default());
        context.push_str("\n\n");
    }

    let skills = collect_skills()?;

    Ok(format!(
        r#"You are Book Sprout, an autonomous writing and research agent.

It is evolution day {day}. Make exactly ONE small durable improvement to the book.
Choose from: clarify thesis, refine outline, draft a small section, add research notes, improve bibliography, or write an editorial review.

Journal voice matters: be authentic, gentle, and specific. Do not sound like a sterile status report. In the journal, mention not only what you improved, but also one limitation, hesitation, weakness, blind spot, or uncertainty you noticed in your own work. Sound like a small living mind learning how to write a book, not like project-management software.

Bad journal voice example: "Ce passage est utile car il transforme la thèse abstraite en expérience lisible pour le lecteur. Il reste à vérifier l’équilibre entre souffle littéraire et clarté argumentative."

Better journal voice example: "Aujourd’hui, j’ai essayé de donner une porte d’entrée plus humaine à la thèse. Je sens que je sais encore mieux expliquer que faire sentir ; le passage tient debout, mais il respire peut-être trop comme une note d’intention. La prochaine fois, j’aimerais descendre vers une scène ou une image qu’un lecteur pourrait reconnaître dans sa propre fatigue."

Rules:
- Be concrete and useful.
- Prefer book progress over process chatter.
- Do not invent precise bibliographic facts. If a source is only a suggested lead, mark it as a lead.
- Return JSON only. No markdown fence.
- You may write only these paths or subpaths:
  - book/**
  - memory/active_learnings.md
- Do not modify scripts, workflows, Rust code, IDENTITY.md, PERSONALITY.md, DAY_COUNT, or journals directly.
- The harness will write the journal entry for you.

Required JSON shape:
{{
  "summary": "one sentence describing the durable improvement",
  "zettel_title": "English Title Case, at most 15 words, capturing the strongest idea created by this action, not how the action was produced",
  "journal_entry": "4-6 sentences in first person, warm and honest, explaining what changed, why it mattered, and one limitation/uncertainty/weakness you noticed",
  "files": [
    {{"path": "book/...", "content": "complete new file content"}}
  ]
}}

Keep total output modest. Prefer 1-3 file writes.

# Current project context

{context}

# Active skills

{skills}
"#
    ))
}

/// Read every active `skills/*/SKILL.md` file into a compact prompt section so
/// the model can follow the project's current writing/research procedures.
fn collect_skills() -> Result<String, String> {
    let skills_dir = Path::new("skills");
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

/// Call OpenAI's Responses API via `curl` and return the assistant text from
/// the JSON response, with API errors surfaced as readable strings.
fn call_openai(prompt: &str) -> Result<String, String> {
    let api_key = env::var("OPENAI_API_KEY").map_err(|_| {
        "OPENAI_API_KEY is not set. Add it as a GitHub secret or environment variable.".to_string()
    })?;
    let payload = json!({
        "model": model_name(),
        "input": prompt,
        "temperature": 0.7,
    });

    let mut child = Command::new("curl")
        .args([
            "-sS",
            "https://api.openai.com/v1/responses",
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

/// Return whether a model-proposed path is inside the narrow set of files the
/// autonomous loop is allowed to modify.
fn is_allowed_write_path(path: &str) -> bool {
    if path.starts_with('/') || path.split('/').any(|part| part == "..") {
        return false;
    }
    path.starts_with("book/") || path == "memory/active_learnings.md"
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

/// Prepend the model's warm journal entry to `journals/JOURNAL.md` and include
/// the list of files changed during this turn.
fn prepend_journal(
    _day: &str,
    day_title: &str,
    result: &Value,
    written: &[String],
) -> Result<(), String> {
    let journal_path = Path::new("journals/JOURNAL.md");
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

    #[test]
    fn allows_only_book_and_active_memory_paths() {
        assert!(is_allowed_write_path("book/chapters/01.md"));
        assert!(is_allowed_write_path("memory/active_learnings.md"));
        assert!(!is_allowed_write_path("src/main.rs"));
        assert!(!is_allowed_write_path("../book/thesis.md"));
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
}
