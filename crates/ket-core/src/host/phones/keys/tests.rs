//! The keys a phone's answer presses, checked against the menus they are
//! for.

use ket_remote::proto::answer::Choice;

use super::*;

/// The bottom of Codex 0.174's screen while it asks to type into a command
/// it left running (`tui/src/bottom_pane/approval_overlay.rs`).
fn typing_menu() -> Vec<String> {
    [
        "  Would you like to send input to terminal 88447?",
        "",
        "  {\"tool\":\"get_launch\"}",
        "",
        "› 1. Yes, proceed (y)",
        "  2. No, and tell Codex what to do differently (esc)",
        "",
        "  Press enter to confirm or esc to cancel",
    ]
    .map(str::to_owned)
    .to_vec()
}

/// The bottom of the same screen once the prompt is gone: Codex at work,
/// its message box empty.
fn working() -> Vec<String> {
    [
        "• Working (12s • esc to interrupt)",
        "",
        "› ",
        "",
        "  ? for shortcuts",
    ]
    .map(str::to_owned)
    .to_vec()
}

#[test]
fn codex_typing_into_a_running_command_is_allowed_with_y_and_declined_with_escape() {
    assert_eq!(
        answer_keys("codex", "write_stdin", Choice::AllowOnce),
        Some(&b"y"[..])
    );
    assert_eq!(
        answer_keys("codex", "write_stdin", Choice::Deny),
        Some(&[0x1b][..])
    );
    // Its menu has nothing that stops it asking.
    assert_eq!(
        answer_keys("codex", "write_stdin", Choice::AllowAlways),
        None
    );
}

#[test]
fn codex_typing_is_answered_only_while_its_menu_shows() {
    let menu = typing_menu();
    assert_eq!(
        answer_on_screen("codex", "write_stdin", Choice::AllowOnce, &|| menu.clone()),
        Ok(b"y".to_vec())
    );
    assert_eq!(
        answer_on_screen("codex", "write_stdin", Choice::Deny, &|| menu.clone()),
        Ok(vec![0x1b])
    );
    // Answered at the desk, which Codex reports nothing of: `y` would land
    // in the message box and Escape stop the turn, so neither is pressed.
    let gone = working();
    for choice in [Choice::AllowOnce, Choice::Deny] {
        assert_eq!(
            answer_on_screen("codex", "write_stdin", choice, &|| gone.clone()),
            Err(AnswerRefused::Changed)
        );
    }
}

#[test]
fn another_codex_prompt_up_in_front_is_not_answered_for_the_typing() {
    // A subagent's command, drawn with the same Yes, proceed.
    let subagent = [
        "  Would you like to run the following command?",
        "",
        "  Thread: Schrodinger",
        "",
        "  $ cargo test",
        "",
        "› 1. Yes, proceed (y)",
        "  2. No, and tell Codex what to do differently (esc)",
    ]
    .map(str::to_owned)
    .to_vec();
    assert_eq!(
        answer_on_screen("codex", "write_stdin", Choice::AllowOnce, &|| {
            subagent.clone()
        }),
        Err(AnswerRefused::Changed)
    );
}

#[test]
fn codex_typing_a_long_input_is_answered_with_its_title_far_above() {
    // The input runs on for more rows than a dialog is read from at the
    // foot of the screen, pushing the title above them.
    let mut screen = vec![
        "  Would you like to send input to terminal 88447?".to_owned(),
        String::new(),
    ];
    screen.extend((0..30).map(|_| "  {\"schema\":\"update_launch\"}".repeat(3)));
    screen.extend(typing_menu().split_off(3));
    assert!(screen.len() > crate::screen::DIALOG_ROWS + 20);
    assert_eq!(
        answer_on_screen("codex", "write_stdin", Choice::AllowOnce, &|| screen
            .clone()),
        Ok(b"y".to_vec())
    );
}

#[test]
fn codex_commands_are_still_answered_without_reading_the_screen() {
    // A command's prompt comes down by its hooks, so its keys are pressed
    // whatever a read of the screen would find.
    for tool in ["Bash", "apply_patch", "request_permissions"] {
        assert_eq!(
            answer_on_screen("codex", tool, Choice::AllowOnce, &working),
            Ok(b"y".to_vec()),
            "{tool}"
        );
    }
    // And only Codex's typing is read off it: an OpenCode tool of the same
    // name is OpenCode's own dialog.
    assert_eq!(
        answer_on_screen("opencode", "write_stdin", Choice::AllowOnce, &working),
        Ok(b"\r".to_vec())
    );
}
