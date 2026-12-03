//! Claude's side of [`super`]: its models, how its transcript says which
//! one a session is on, and the command that changes it.

/// Claude's model aliases, as `/model` and `--model` take them, newest
/// family first.
pub(super) const MODELS: [(&str, &str); 4] = [
    ("fable", "Fable"),
    ("opus", "Opus"),
    ("sonnet", "Sonnet"),
    ("haiku", "Haiku"),
];

/// Claude's effort levels, as `/effort` and `--effort` take them, as of
/// Claude Code 2.1.288.
pub(super) const EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];

/// The alias of Claude model id `id` — `claude-opus-5-5` is `opus` — or the
/// id itself for one with none.
pub(super) fn alias(id: &str) -> String {
    MODELS
        .iter()
        .find(|(alias, _)| id.contains(alias))
        .map_or_else(|| id.to_owned(), |(alias, _)| (*alias).to_owned())
}

/// The model and effort on one of Claude's replies.
pub(super) fn record(line: &[u8]) -> Option<(String, String)> {
    let marker = b"\"assistant\"";
    if !line.windows(marker.len()).any(|w| w == marker) {
        return None;
    }
    let record: serde_json::Value = serde_json::from_slice(line).ok()?;
    if record.get("type")?.as_str()? != "assistant" {
        return None;
    }
    let model = record.get("message")?.get("model")?.as_str()?;
    // Claude's own placeholder for a reply no model wrote.
    if model.starts_with('<') {
        return None;
    }
    let effort = record
        .get("effort")
        .and_then(|e| e.as_str())
        .unwrap_or_default();
    Some((alias(model), effort.to_owned()))
}

/// The model a `/model` typed by hand switched the session to, read off the
/// record Claude files its answer under:
///
/// ```text
/// <local-command-stdout>Set model to `Opus 5.5` and saved as your default for new sessions
/// ```
///
/// A reply names its model only once there is one, so without this a change
/// made at the Mac is not known until the next turn ends.
pub(super) fn switched(line: &[u8]) -> Option<String> {
    const SAID: &str = "<local-command-stdout>Set model to ";
    let marker = b"Set model to";
    if !line.windows(marker.len()).any(|w| w == marker) {
        return None;
    }
    let record: serde_json::Value = serde_json::from_slice(line).ok()?;
    if record.get("type")?.as_str()? != "user" {
        return None;
    }
    // A string, as Claude writes its own commands' output: a tool's result
    // quoting these words is a list, and is not this.
    let said = record.get("message")?.get("content")?.as_str()?;
    let named = said.trim_start().strip_prefix(SAID)?.to_lowercase();
    MODELS
        .iter()
        .find(|(alias, _)| named.contains(alias))
        .map(|(alias, _)| (*alias).to_owned())
}

/// What is typed to put a session on `model`, one of [`MODELS`]' aliases.
pub(super) fn model_command(model: &str) -> String {
    format!("/model {model}")
}
