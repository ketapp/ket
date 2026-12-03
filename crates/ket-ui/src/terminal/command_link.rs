//! Commands spelled out in a terminal's text that a click can run: for now,
//! anything starting `npm run`. The URL half of the same job is `url_token`
//! in the parent module. Both feed `row_link_spans`, which underlines them,
//! and `link_at`, which turns a click on one into its menu.
//!
//! An agent's inline code reaches the screen without its backticks, so a
//! command sits in prose with nothing marking where it ends. It is taken to
//! be `npm run`, the script's name and any flags after it (`-- --watch`),
//! each with its value where it has one (`--port 3000`), and to stop at the
//! first other word or at punctuation that ends a sentence:
//! `Run npm run dev, then …` finds `npm run dev`. A `-` standing alone is
//! prose, a dash, not a flag.
//!
//! Run types what was found into a shell, and a terminal shows text anyone
//! could have written: a README, a log, an agent told what to print. So a
//! command holds only the characters a script's name or a flag is made of,
//! and ends at the first other one: `npm run dev;curl … | sh` finds
//! `npm run dev`, and `npm run x$(…)` finds `npm run x`. Nothing the shell
//! would read as another command, a substitution or a redirect gets in.
//!
//! Like a URL, a command never spans rows. One that wrapped is found only as
//! far as its first row's end.

use std::ops::Range;

/// Every command spelled out in a row of text, left to right.
pub(super) fn row_command_spans(chars: &[char]) -> Vec<Range<usize>> {
    let words = words(chars);
    let mut spans = Vec::new();
    let mut at = 0;
    while at < words.len() {
        match command_at(chars, &words, at) {
            Some((span, next)) => {
                spans.push(span);
                at = next;
            }
            None => at += 1,
        }
    }
    spans
}

/// The columns of the command in `chars` that covers column `col`, if that
/// column is inside one.
pub(super) fn command_span(chars: &[char], col: usize) -> Option<Range<usize>> {
    row_command_spans(chars)
        .into_iter()
        .find(|span| span.contains(&col))
}

/// The whitespace-delimited words of a row, as column ranges.
fn words(chars: &[char]) -> Vec<Range<usize>> {
    let mut words = Vec::new();
    let mut col = 0;
    while col < chars.len() {
        if chars[col].is_whitespace() {
            col += 1;
            continue;
        }
        let start = col;
        while col < chars.len() && !chars[col].is_whitespace() {
            col += 1;
        }
        words.push(start..col);
    }
    words
}

/// The command starting at word `first`, if one does, and the index of the
/// first word after it.
fn command_at(
    chars: &[char],
    words: &[Range<usize>],
    first: usize,
) -> Option<(Range<usize>, usize)> {
    let text = |range: &Range<usize>| chars[range.clone()].iter().collect::<String>();

    let npm = &words[first];
    let mut start = npm.start;
    while start < npm.end && is_opener(chars[start]) {
        start += 1;
    }
    if text(&(start..npm.end)) != "npm" || text(words.get(first + 1)?) != "run" {
        return None;
    }

    // The script's name, then any flags; punctuation trailing one of them
    // ends the sentence, and the command with it, as does any character the
    // shell would make more of.
    let mut end = words[first + 1].end;
    let mut next = first + 2;
    // Whether the word before was a flag that a value may follow: `--port`,
    // not `--port=3000` and not the `--` that hands the rest to the script.
    let mut takes_value = false;
    // Where the command ends without its last word, should that be a `--`
    // with nothing after it.
    let mut before_dashes = None;
    while let Some(word) = words.get(next) {
        let plain = (word.start..word.end)
            .find(|&col| !is_plain(chars[col]))
            .unwrap_or(word.end);
        let trimmed = trim_closers(chars, &(word.start..plain));
        if trimmed.is_empty() {
            break;
        }
        let said = text(&trimmed);
        let flag = said.starts_with('-');
        if next > first + 2 && (said == "-" || !(flag || takes_value)) {
            break;
        }
        takes_value = flag && said != "--" && !said.contains('=');
        before_dashes = (said == "--").then_some(end);
        end = trimmed.end;
        next += 1;
        if trimmed.end < word.end {
            break;
        }
    }
    // `npm run` alone only lists the scripts, and in prose is more often
    // talk about a run than a command.
    (next > first + 2).then_some((start..before_dashes.unwrap_or(end), next))
}

/// Whether `c` can be part of a script's name or a flag: nothing a shell
/// reads as more than a letter of a word.
fn is_plain(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, ':' | '_' | '.' | '/' | '@' | '=' | '-')
}

/// What prose opens around a command: a bracket, a quote, a stray backtick.
fn is_opener(c: char) -> bool {
    matches!(c, '(' | '[' | '<' | '\'' | '"' | '`')
}

/// `word` without the punctuation prose closes around a command: a full
/// stop, a comma, a bracket, a quote, a stray backtick.
fn trim_closers(chars: &[char], word: &Range<usize>) -> Range<usize> {
    let mut end = word.end;
    while end > word.start
        && matches!(
            chars[end - 1],
            '.' | ',' | ';' | ':' | '!' | '?' | ')' | ']' | '>' | '\'' | '"' | '`'
        )
    {
        end -= 1;
    }
    word.start..end
}
