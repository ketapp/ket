//! Claude's side of [`super`]: how it words a limit, which of its models a
//! one-model limit names, and when changing model has lifted it.

use super::{Hit, Scope};

/// Claude Code names its errors, so the name decides where there is one, and
/// the words only say which limit. As Claude Code 2.1 writes them:
///
/// ```text
/// You've hit your session limit · resets 10:40pm (America/New_York)
/// You've hit your weekly limit · resets Oct 19 at 1am (America/New_York)
/// You've reached your Opus limit. Run /usage-credits to continue or switch models with /model.
/// ```
pub(super) fn classify(code: Option<&str>, said: &str) -> Option<Hit> {
    let limit = match code {
        Some(code) => code == "rate_limit",
        None => {
            let yours = said.contains("you've hit your") || said.contains("you've reached your");
            (yours && said.contains("limit")) || said.contains("usage limit")
        }
    };
    if !limit {
        return None;
    }
    let scope = if said.contains("/model") || said.contains("switch models") {
        Scope::Model
    } else {
        Scope::Plan
    };
    Some(Hit {
        scope,
        window: super::window(said),
    })
}

/// The model a one-model stop names, as Claude wrote it: `Fable`, from
/// "You've reached your Fable limit. …". `None` when the words are not
/// those. Only asked of a stop of [`Scope::Model`]. The phone's `spentModel`.
pub fn spent_model(said: &str) -> Option<&str> {
    let said = said.trim();
    let after = ["You've reached your ", "You’ve reached your "]
        .iter()
        .find_map(|lead| said.strip_prefix(lead))?;
    let (named, _) = after.split_once(" limit")?;
    let named = named.trim();
    (!named.is_empty()).then_some(named)
}

/// Whether a session stopped by the one-model limit `said` names, and now on
/// `model` — an alias, as [`crate::agent_model`] reads it — has moved off
/// the model that ran out, so nothing stops it any more.
pub fn lifted(said: &str, model: &str) -> bool {
    let Some(spent) = spent_model(said) else {
        return false;
    };
    let (spent, model) = (spent.to_lowercase(), model.to_lowercase());
    !model.is_empty() && !spent.contains(&model) && !model.contains(&spent)
}
