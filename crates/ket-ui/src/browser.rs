//! Ephemeral in-app browser tabs.
//!
//! macOS supplies the engine: Wry creates a `WKWebView`, and
//! [`crate::browser_view`] keeps it in a native child view aligned with the
//! GPUI pane that owns it. Native child views always sit above GPUI's
//! compositor, so this module explicitly hides them when a different tab or
//! an overlay is visible.
//!
//! Built with the `chromium` feature, the page is Chromium's instead, in the
//! same kind of child view: everything here but the calls into the engine is
//! shared, and those are Chromium's — see [`crate::chromium`].

#[cfg(target_os = "macos")]
use gpui::FontWeight;
use gpui::{
    AnyElement, ClipboardItem, Context, Entity, KeyDownEvent, Pixels, Point, SharedString, Window,
    div, prelude::*, px,
};

use ket_core::id::WorktreeId;

use crate::Shell;
#[cfg(target_os = "macos")]
use crate::browser_view::NativeBrowser;
#[cfg(target_os = "macos")]
use crate::fonts::Prose as _;
use crate::input::{Style, TextInput, is_text, text_field};
use crate::paint::paint;
use crate::system_browsers::SystemBrowser;
use crate::tabs::{PaneId, Tab, TabKind};
#[cfg(target_os = "macos")]
use crate::ui::TITLE;
use crate::ui::button::{button, icon_button};
use crate::ui::icon::Icon;
#[cfg(target_os = "macos")]
use crate::ui::icon::sized_icon;
use crate::ui::menu::{MenuEntry, MenuItem, MenuKey, OpenMenu};

/// Process-local identity for one browser tab.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct BrowserId(pub(crate) u64);

/// Chromium's blue, for its mark on the browser entries: like Android's on
/// the emulator entry, the mark has no monochrome form.
#[cfg(feature = "chromium")]
const CHROMIUM_BLUE: gpui::Rgba = gpui::Rgba {
    r: 0.259,
    g: 0.522,
    b: 0.957,
    a: 1.0,
};

/// Gives a menu entry that opens a browser tab its mark: Chromium's, in a ket
/// built with it, as the simulator entries carry Apple's and Android's; a
/// browser window in one whose pages are WebKit's.
pub(crate) fn browser_mark<T>(item: MenuItem<T>) -> MenuItem<T> {
    #[cfg(feature = "chromium")]
    {
        item.tinted_icon(Icon::Chromium, CHROMIUM_BLUE)
    }
    #[cfg(not(feature = "chromium"))]
    {
        item.icon(Icon::BrowserWindow)
    }
}

/// A browser tab's mark, and its own colour where it has one: the same as
/// [`browser_mark`] gives the entries that open the tab, so a tab and the
/// entry that opened it agree. `None` takes the tab strip's dim text colour.
pub(crate) fn browser_tab_mark() -> (Icon, Option<gpui::Rgba>) {
    #[cfg(feature = "chromium")]
    {
        (Icon::Chromium, Some(CHROMIUM_BLUE))
    }
    #[cfg(not(feature = "chromium"))]
    {
        (Icon::BrowserWindow, None)
    }
}

/// Browser UI and, on macOS, its native child view: created on the tab's
/// first render with WebKit, and as the tab opens with Chromium.
pub(crate) struct BrowserHandle {
    address: Entity<TextInput>,
    #[cfg(target_os = "macos")]
    pub(crate) view: Option<std::rc::Rc<NativeBrowser>>,
    #[cfg(target_os = "macos")]
    pub(crate) shown: bool,
    /// The page the native view loads when it is created, for a tab opened
    /// on a link rather than blank.
    #[cfg(all(target_os = "macos", not(feature = "chromium")))]
    initial: Option<String>,
    /// The page's address as it last reported loading one — a link clicked,
    /// a redirect, back or forward — and whether the address field has
    /// shown it yet. It waits while the field is being typed in.
    #[cfg(target_os = "macos")]
    page: Option<(String, bool)>,
    /// Hears the page's loads — with Chromium, everything it reports; dropped
    /// with the tab.
    #[cfg(target_os = "macos")]
    pub(crate) loads: Option<gpui::Task<()>>,
    /// While ket's own menus or popovers are over the pane: the still of the
    /// page the pane shows in place of the live one, which is hidden — see
    /// [`Shell::sync_browser_visibility`].
    #[cfg(target_os = "macos")]
    still: Still,
    /// No address yet: the tab was opened blank and nothing has loaded. The
    /// page stays hidden so the pane shows in the theme's colour, rather than
    /// WebKit's white `about:blank` — Wry cannot colour a page's background
    /// on macOS.
    #[cfg(target_os = "macos")]
    blank: bool,
    /// The host the address last entered names, when it does not exist: the
    /// pane shows a not-found page in place of the page — see
    /// [`Shell::look_up_host`]. Chromium shows its own.
    #[cfg(all(target_os = "macos", not(feature = "chromium")))]
    unreachable: Option<String>,
    /// What the Chromium page has reported about itself.
    #[cfg(feature = "chromium")]
    pub(crate) chromium: crate::chromium::PageState,
    pub(crate) error: Option<SharedString>,
}

/// Where a browser pane is with its still, while something is over it.
#[cfg(target_os = "macos")]
#[derive(Default)]
enum Still {
    /// Nothing is over the pane: the live page shows.
    #[default]
    None,
    /// Asked for. The live page stays up until it comes, a frame or two, so
    /// the pane never goes blank in between.
    Taking,
    /// Drawn under the live page for this many more frames before the live
    /// page hides. Hiding a native view takes effect at once and presenting
    /// a gpui frame does not, so hiding it the frame the still first drew
    /// left a frame with neither: a blink of empty pane.
    Settling(std::sync::Arc<gpui::RenderImage>, u8),
    /// Shown, with the live page hidden behind it.
    Shown(std::sync::Arc<gpui::RenderImage>),
    /// The engine gave none, or not in time: the pane is blank behind the
    /// overlay, as it always was before stills.
    Failed,
}

impl BrowserHandle {
    pub(crate) fn new(url: Option<String>, cx: &mut Context<Shell>) -> Self {
        let address = TextInput::new("Enter URL", cx);
        address.update(cx, |input, _| match &url {
            Some(url) => input.set_text(url),
            // Blank: there is nothing to look at until an address is typed.
            None => input.request_focus(),
        });
        cx.observe(&address, |_, _, cx| cx.notify()).detach();
        #[cfg(not(target_os = "macos"))]
        let _ = url;
        #[cfg(target_os = "macos")]
        let blank = url.is_none();
        Self {
            address,
            #[cfg(target_os = "macos")]
            view: None,
            #[cfg(target_os = "macos")]
            shown: false,
            #[cfg(all(target_os = "macos", not(feature = "chromium")))]
            initial: url,
            #[cfg(target_os = "macos")]
            page: None,
            #[cfg(target_os = "macos")]
            loads: None,
            #[cfg(target_os = "macos")]
            still: Still::None,
            #[cfg(target_os = "macos")]
            blank,
            #[cfg(all(target_os = "macos", not(feature = "chromium")))]
            unreachable: None,
            #[cfg(feature = "chromium")]
            chromium: crate::chromium::PageState::default(),
            error: None,
        }
    }

    /// Whether there is a page to show: something has loaded, and the
    /// address last entered exists.
    #[cfg(all(target_os = "macos", not(feature = "chromium")))]
    fn has_page(&self) -> bool {
        !self.blank && self.unreachable.is_none()
    }

    /// Whether there is a page to show: something has loaded, and its
    /// renderer has not ended.
    #[cfg(feature = "chromium")]
    fn has_page(&self) -> bool {
        !self.blank && self.chromium.crashed.is_none() && self.chromium.dialog.is_none()
    }

    /// Whether the toolbar's back and forward go anywhere. WebKit does not
    /// say, so both stay on.
    #[cfg(not(feature = "chromium"))]
    fn history(&self) -> (bool, bool) {
        (true, true)
    }

    /// Whether the toolbar's back and forward go anywhere, as the page last
    /// said.
    #[cfg(feature = "chromium")]
    fn history(&self) -> (bool, bool) {
        (self.chromium.back, self.chromium.forward)
    }

    /// Whether the address field holds somewhere other than the page it
    /// shows: what the field's arrow is there to go to. A trailing slash is
    /// no difference, since a page reports `/` where none was typed.
    fn address_edited(&self, cx: &gpui::App) -> bool {
        let text = self.address.read(cx).text();
        if text.trim().is_empty() {
            return false;
        }
        #[cfg(target_os = "macos")]
        {
            let typed = normalize_url(&text);
            self.page
                .as_ref()
                .is_none_or(|(page, _)| page.trim_end_matches('/') != typed.trim_end_matches('/'))
        }
        #[cfg(not(target_os = "macos"))]
        true
    }
}

/// Where a link clicked in a terminal opens.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum LinkAction {
    /// A new browser tab beside the terminal.
    Ket,
    /// Whatever the system opens URLs with.
    System,
    /// Another browser installed here, named outright.
    Other(SystemBrowser),
    /// Copy the link's full URL, or the command, to the clipboard.
    Copy,
    /// Run a clicked command in a new terminal tab beside the terminal.
    Run,
}

/// The menu a clicked terminal link or command opens, and what it was
/// opened for.
pub(crate) struct LinkMenu {
    menu: OpenMenu<LinkAction>,
    uri: String,
    /// The terminal's pane, which a ket browser tab opens in.
    pane: PaneId,
}

/// The link menu's width.
const LINK_MENU_W: Pixels = px(240.0);

/// How much of a link the menu's caption spells out before eliding the rest.
const LINK_CAPTION_CHARS: usize = 36;

/// How long a Chromium page's still may take before the pane gives up on it
/// — see `Shell::take_browser_still`.
#[cfg(feature = "chromium")]
const STILL_WAIT: std::time::Duration = std::time::Duration::from_millis(200);

impl LinkMenu {
    /// A link's menu with no other browser in it, as the tests want it.
    #[cfg(test)]
    fn new(uri: String, pane: PaneId, at: Point<Pixels>) -> Self {
        Self::link(uri, pane, at, Vec::new())
    }

    /// A link's menu, offering `others` after the default browser.
    fn link(
        uri: String,
        pane: PaneId,
        at: Point<Pixels>,
        others: Vec<(SystemBrowser, crate::system_browsers::BrowserIcon)>,
    ) -> Self {
        let mut entries = vec![
            MenuEntry::Item(browser_mark(MenuItem::new(
                LinkAction::Ket,
                "Open in ket Browser",
            ))),
            MenuEntry::Item(
                MenuItem::new(LinkAction::System, "Open in Default Browser")
                    .icon(Icon::ExternalLink),
            ),
        ];
        entries.extend(others.into_iter().map(|(browser, icon)| {
            let item = MenuItem::new(
                LinkAction::Other(browser),
                format!("Open in {}", browser.name),
            );
            MenuEntry::Item(match icon {
                Some(icon) => item.image(icon),
                None => item.icon(Icon::ExternalLink),
            })
        }));
        entries.push(MenuEntry::Item(
            MenuItem::new(LinkAction::Copy, "Copy Link").icon(Icon::Copy),
        ));
        Self::with(uri, pane, at, entries)
    }

    /// The menu for a command clicked in a terminal: run it, or copy it.
    fn command(command: String, pane: PaneId, at: Point<Pixels>) -> Self {
        let entries = vec![
            MenuEntry::Item(
                MenuItem::new(LinkAction::Run, "Run in New Terminal").icon(Icon::Terminal),
            ),
            MenuEntry::Item(MenuItem::new(LinkAction::Copy, "Copy Command").icon(Icon::Copy)),
        ];
        Self::with(command, pane, at, entries)
    }

    fn with(
        uri: String,
        pane: PaneId,
        at: Point<Pixels>,
        entries: Vec<MenuEntry<LinkAction>>,
    ) -> Self {
        let caption: String = if uri.chars().count() > LINK_CAPTION_CHARS {
            let head: String = uri.chars().take(LINK_CAPTION_CHARS - 1).collect();
            format!("{head}…")
        } else {
            uri.clone()
        };
        Self {
            menu: OpenMenu::new("terminal-link".into(), None, LINK_MENU_W, entries)
                .with_header(caption)
                .at(at),
            uri,
            pane,
        }
    }

    fn clipboard_item(self) -> ClipboardItem {
        ClipboardItem::new_string(self.uri)
    }
}

impl Shell {
    /// Opens a fresh, private browser tab in the pane whose `+` menu was used.
    pub(crate) fn open_browser_tab_in(&mut self, pane: PaneId, cx: &mut Context<Self>) {
        self.open_browser_tab_with(pane, None, cx);
    }

    /// Opens a browser tab in `pane`, blank or already on `url`.
    fn open_browser_tab_with(&mut self, pane: PaneId, url: Option<String>, cx: &mut Context<Self>) {
        let Some(worktree) = self.selected_id() else {
            return;
        };
        self.open_browser_tab_at(&worktree, pane, url, cx);
    }

    /// Opens a browser tab in `pane` of `worktree`'s space, blank or already
    /// on `url`, and says which — `None` when the pane is not there. With
    /// Chromium the page is created now, on screen or not.
    pub(crate) fn open_browser_tab_at(
        &mut self,
        worktree: &WorktreeId,
        pane: PaneId,
        url: Option<String>,
        cx: &mut Context<Self>,
    ) -> Option<BrowserId> {
        let id = BrowserId(self.next_browser);
        self.next_browser += 1;
        #[cfg(feature = "chromium")]
        let start = url.clone().unwrap_or_else(|| "about:blank".to_owned());
        self.browsers.insert(id, BrowserHandle::new(url, cx));

        let opened = self.spaces.get_mut(worktree).is_some_and(|space| {
            space.open_tab_in(
                pane,
                Tab {
                    title: "Browser".into(),
                    renamed: false,
                    pinned: false,
                    preview: false,
                    kind: TabKind::Browser(id),
                },
            )
        });
        if !opened {
            self.browsers.remove(&id);
            return None;
        }
        #[cfg(feature = "chromium")]
        self.open_chromium(id, worktree, &start, cx);
        Some(id)
    }

    /// Asks where a link clicked in a terminal should open, from a menu at
    /// the pointer.
    pub(crate) fn open_link_menu(&mut self, uri: String, pane: PaneId, at: Point<Pixels>) {
        self.menu = None;
        let others = crate::system_browsers::installed();
        self.link_menu = Some(LinkMenu::link(uri, pane, at, others));
    }

    /// The menu for a command clicked in a terminal: Run or Copy.
    pub(crate) fn open_command_menu(&mut self, command: String, pane: PaneId, at: Point<Pixels>) {
        self.menu = None;
        self.link_menu = Some(LinkMenu::command(command, pane, at));
    }

    fn run_link_action(&mut self, action: LinkAction, cx: &mut Context<Self>) {
        let Some(open) = self.link_menu.take() else {
            return;
        };
        match action {
            LinkAction::Ket => {
                self.open_browser_tab_with(open.pane, Some(open.uri), cx);
                self.persist_layout();
            }
            LinkAction::System => cx.open_url(&open.uri),
            LinkAction::Other(browser) => browser.open(&open.uri),
            LinkAction::Copy => cx.write_to_clipboard(open.clipboard_item()),
            LinkAction::Run => self.run_in_new_terminal(open.pane, open.uri, cx),
        }
        cx.notify();
    }

    /// Routes keyboard navigation to the link menu while it is open.
    pub(crate) fn link_menu_key(&mut self, event: &KeyDownEvent, cx: &mut Context<Self>) -> bool {
        let Some(open) = self.link_menu.as_mut() else {
            return false;
        };
        match open.menu.key(event) {
            MenuKey::Ignored => return false,
            MenuKey::Consumed => {}
            MenuKey::Close => self.link_menu = None,
            MenuKey::Run(action) => self.run_link_action(action, cx),
        }
        cx.notify();
        true
    }

    /// Renders the link menu.
    pub(crate) fn link_menu_view(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let open = self.link_menu.as_ref()?;
        Some(open.menu.view(
            &self.theme,
            cx,
            |shell, action, cx| shell.run_link_action(*action, cx),
            |shell, cx| {
                shell.link_menu = None;
                cx.notify();
            },
        ))
    }

    /// Removes native views after their owning tabs or panes have closed.
    pub(crate) fn prune_browsers(&mut self) {
        let live: Vec<_> = self
            .spaces
            .values()
            .flat_map(|space| space.browser_ids())
            .collect();
        self.browsers.retain(|id, _| live.contains(id));
    }

    /// Whether an overlay must cover the pane area occupied by native views.
    pub(crate) fn browser_occluded(&self) -> bool {
        // A tab in the air counts. A WKWebView sits above everything GPUI
        // draws, so while one is showing this pane can neither report the
        // pointer crossing it nor be covered by a drop wash — a browser would
        // be the one pane in the window a tab could not be dropped into.
        self.tab_dragging
            || self.modal_open()
            || self.menu.is_some()
            || self.tab_context_menu.is_some()
            || self.link_menu.is_some()
            || self.tab_open_in.is_some()
            || self.tab_snippets.is_some()
            || self.worktree_menu.is_some()
            || self.token_reduction_menu.is_some()
            || self.worktree_snippet_menu.is_some()
            || self.project_menu.is_some()
            || self.tucked_menu.is_some()
            || self.popup.is_some()
            || self.palette.open
            || self.finder.open
    }

    /// Browser tabs selected in all visible leaves of the current worktree.
    pub(crate) fn active_browser_ids(&self) -> Vec<BrowserId> {
        self.space()
            .map_or_else(Vec::new, |space| space.active_browser_ids())
    }

    /// Prevents the shell's render-time focus repair from stealing the
    /// keyboard back from a visible WKWebView.
    pub(crate) fn browser_owns_focus(&self) -> bool {
        #[cfg(target_os = "macos")]
        {
            !self.browser_occluded()
                && self.active_browser_ids().into_iter().any(|id| {
                    self.browsers
                        .get(&id)
                        .is_some_and(|browser| browser.shown && browser.view.is_some())
                })
        }

        #[cfg(not(target_os = "macos"))]
        {
            false
        }
    }

    /// Keeps every native child view in step with tab and overlay state.
    ///
    /// A page under one of ket's menus, popups or dialogs is not just hidden
    /// — that left the pane blank behind the menu. It is swapped for a still
    /// of itself, taken as the overlay opens: the live page stays up until the
    /// still arrives, a frame or two, then hides behind it, and comes back
    /// when the overlay closes. The page does not move while it is a still,
    /// and does not take clicks, which go to whatever is over it.
    pub(crate) fn sync_browser_visibility(&mut self, cx: &mut Context<Self>) {
        // A drag that ended where no listener could hear it — released outside
        // the window, or dropped when the application was deactivated — would
        // otherwise leave `tab_dragging` set and every browser pane blank for
        // the rest of the session. gpui's own view of it is authoritative, and
        // this runs at the top of every frame. See `Shell::render`.
        if self.tab_dragging && !cx.has_active_drag() {
            self.tab_dragging = false;
        }

        #[cfg(target_os = "macos")]
        {
            let active = self.active_browser_ids();
            let occluded = self.browser_occluded();
            let mut stills = Vec::new();
            let mut settling = false;
            for (id, browser) in &mut self.browsers {
                let visible = active.contains(id);
                if !visible || !occluded {
                    browser.still = Still::None;
                } else if matches!(browser.still, Still::None)
                    && browser.view.is_some()
                    && browser.has_page()
                {
                    browser.still = Still::Taking;
                    stills.push(*id);
                } else if let Still::Settling(image, frames) = &browser.still {
                    browser.still = match frames {
                        0 => Still::Shown(image.clone()),
                        n => Still::Settling(image.clone(), n - 1),
                    };
                    settling = true;
                }
                // Live while nothing is over it, while its still is on the
                // way, and while the still settles in underneath it — and
                // never while it has nothing to show.
                let should_show = visible
                    && browser.has_page()
                    && (!occluded || matches!(browser.still, Still::Taking | Still::Settling(..)));
                if browser.shown == should_show {
                    continue;
                }
                if let Some(view) = browser.view.as_ref() {
                    if should_show {
                        // Its frame comes back with this frame's layout —
                        // see `NativeBrowser::place`.
                        view.show();
                    } else {
                        view.hide();
                    }
                }
                browser.shown = should_show;
            }
            // A still settling in needs the next frames to come, though
            // nothing else may change in them.
            if settling {
                cx.notify();
            }
            for id in stills {
                self.take_browser_still(id, cx);
            }
        }

        #[cfg(not(target_os = "macos"))]
        let _ = cx;
    }

    /// Asks the engine for a still of the page in browser `id`, and puts it
    /// in the pane when it comes — unless the overlay that wanted it has
    /// gone.
    #[cfg(target_os = "macos")]
    fn take_browser_still(&mut self, id: BrowserId, cx: &mut Context<Self>) {
        let Some(view) = self
            .browsers
            .get(&id)
            .and_then(|browser| browser.view.clone())
        else {
            return;
        };
        let still = view.still();
        // Chromium's comes through its DevTools protocol, behind whatever
        // the page is busy with, while the menu that wanted it waits under
        // the live page: past a moment, the pane goes blank behind the menu
        // instead, and a still that comes later is not used.
        #[cfg(feature = "chromium")]
        let still = {
            use gpui::FutureExt as _;
            let still = still.with_timeout(STILL_WAIT, cx.background_executor());
            async move { still.await.ok().flatten() }
        };
        let svg = cx.svg_renderer();
        let decoder = cx.background_executor().clone();
        cx.spawn(async move |this: gpui::WeakEntity<Shell>, cx| {
            // Decoded by gpui, off the main thread, in its own optimised code
            // — see `browser_snapshot` for why not by hand.
            let image = match still.await {
                Some(still) => {
                    decoder
                        .spawn(async move { still.image()?.to_image_data(svg).ok() })
                        .await
                }
                None => None,
            };
            let _ = this.update(cx, |shell, cx| {
                let Some(browser) = shell.browsers.get_mut(&id) else {
                    return;
                };
                // Closed before it came: the live page is already back.
                if !matches!(browser.still, Still::Taking) {
                    return;
                }
                browser.still = match image {
                    Some(image) => Still::Settling(image, 2),
                    None => Still::Failed,
                };
                shell.sync_browser_visibility(cx);
                cx.notify();
            });
        })
        .detach();
    }

    /// Whether a page's JavaScript prompt field has the keyboard — never
    /// without Chromium, whose pages are the only ones that show one in ket.
    pub(crate) fn chromium_dialog_typing_any(&self, window: &Window, cx: &gpui::App) -> bool {
        #[cfg(feature = "chromium")]
        return self.chromium_dialog_typing(window, cx);
        #[cfg(not(feature = "chromium"))]
        {
            let _ = (window, cx);
            false
        }
    }

    /// Keys for a page's JavaScript prompt field, with Chromium — see
    /// `Shell::chromium_dialog_key`.
    pub(crate) fn chromium_dialog_key_any(
        &mut self,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        #[cfg(feature = "chromium")]
        return self.chromium_dialog_key(event, window, cx);
        #[cfg(not(feature = "chromium"))]
        {
            let _ = (event, window, cx);
            false
        }
    }

    /// Whether any browser address field currently owns GPUI keyboard focus.
    pub(crate) fn browser_typing(&self, window: &Window, cx: &gpui::App) -> bool {
        self.browsers
            .values()
            .any(|browser| browser.address.read(cx).is_focused(window))
    }

    /// Routes editing commands and submit/cancel for the active URL field.
    pub(crate) fn browser_key(
        &mut self,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let Some(id) = self.active_browser_ids().into_iter().find(|id| {
            self.browsers
                .get(id)
                .is_some_and(|browser| browser.address.read(cx).is_focused(window))
        }) else {
            return false;
        };
        // Clicked into, the page took the keyboard while the field kept
        // gpui's focus: the field lets go, and a chord such as ⌘C goes on to
        // the Edit menu and the page rather than to the field. gpui's focus
        // goes back to the shell, not nowhere: with none, ket's actions and
        // shortcuts have no view to reach, and the focus repair leaves it
        // that way while a native view has the keyboard.
        #[cfg(feature = "chromium")]
        if self.browsers[&id]
            .view
            .as_ref()
            .is_some_and(|view| view.page_has_keyboard())
        {
            window.focus(&self.focus);
            return false;
        }
        let address = self.browsers[&id].address.clone();

        // Printable text must continue to GPUI's input context, while still
        // preventing the shell's shortcuts from seeing it.
        if is_text(&event.keystroke) {
            return true;
        }
        if address.update(cx, |input, cx| input.key(&event.keystroke, cx)) {
            return true;
        }

        match event.keystroke.key.as_str() {
            "enter" => self.navigate_browser(id, cx),
            "escape" => {
                window.focus(&self.focus);
                self.focus_browser_page(id);
            }
            // Let application shortcuts such as Cmd-W continue to the action
            // system after the field has declined them.
            _ => return false,
        }
        true
    }

    fn navigate_browser(&mut self, id: BrowserId, cx: &mut Context<Self>) {
        #[cfg(target_os = "macos")]
        if let Some(browser) = self.browsers.get_mut(&id) {
            browser.blank = false;
            #[cfg(not(feature = "chromium"))]
            {
                browser.unreachable = None;
            }
            #[cfg(feature = "chromium")]
            {
                browser.chromium.crashed = None;
            }
        }
        let Some(browser) = self.browsers.get(&id) else {
            return;
        };
        let url = normalize_url(&browser.address.read(cx).text());
        browser.address.update(cx, |input, _| input.set_text(&url));

        #[cfg(all(target_os = "macos", not(feature = "chromium")))]
        if let Some(view) = browser.view.as_ref() {
            if let Err(error) = view.raw().load_url(&url) {
                self.note = Some(format!("could not open {url}: {error}").into());
                return;
            }
            self.focus_browser_page(id);
        }
        #[cfg(all(target_os = "macos", not(feature = "chromium")))]
        self.look_up_host(id, url, cx);

        // Chromium shows its own page for an address it cannot reach.
        #[cfg(feature = "chromium")]
        if let Some(view) = browser.view.as_ref() {
            view.page().navigate(&url);
            self.focus_browser_page(id);
        }
    }

    /// Looks up the host `url` names, off the main thread, and puts the
    /// not-found page up in browser `id` if there is no such host. WebKit
    /// tells only its delegate when a load fails, and Wry's never listens, so
    /// without this a mistyped address left the tab white.
    #[cfg(all(target_os = "macos", not(feature = "chromium")))]
    fn look_up_host(&self, id: BrowserId, url: String, cx: &mut Context<Self>) {
        let Some(host) = url_host(&url) else {
            return;
        };
        let lookup = cx.background_executor().spawn({
            let host = host.clone();
            async move {
                use std::net::ToSocketAddrs as _;
                (host.as_str(), 80).to_socket_addrs().is_ok()
            }
        });
        cx.spawn(async move |this: gpui::WeakEntity<Shell>, cx| {
            if lookup.await {
                return;
            }
            let _ = this.update(cx, |shell, cx| {
                let Some(browser) = shell.browsers.get_mut(&id) else {
                    return;
                };
                // The tab has moved on: this answer is for an address it left.
                if browser.address.read(cx).text() != url {
                    return;
                }
                browser.unreachable = Some(host);
                shell.sync_browser_visibility(cx);
                cx.notify();
            });
        })
        .detach();
    }

    /// Back or forward in the page's own history. Through the page, since
    /// Wry offers no such call; at either end of the history it does nothing.
    fn browser_history(&mut self, id: BrowserId, back: bool) {
        // The not-found page stands where a new entry would: back from it is
        // the page under it, or the blank tab if there was none — with the
        // mistyped address left in the field to fix.
        #[cfg(all(target_os = "macos", not(feature = "chromium")))]
        if back
            && let Some(browser) = self.browsers.get_mut(&id)
            && browser.unreachable.take().is_some()
        {
            match browser.page.as_mut() {
                Some((_, shown)) => *shown = false,
                None => browser.blank = true,
            }
            return;
        }

        #[cfg(all(target_os = "macos", not(feature = "chromium")))]
        if let Some(view) = self
            .browsers
            .get(&id)
            .and_then(|browser| browser.view.as_ref())
        {
            let script = if back {
                "history.back()"
            } else {
                "history.forward()"
            };
            let _ = view.raw().evaluate_script(script);
        }

        #[cfg(feature = "chromium")]
        if let Some(view) = self
            .browsers
            .get(&id)
            .and_then(|browser| browser.view.as_ref())
        {
            if back {
                view.page().back();
            } else {
                view.page().forward();
            }
        }

        #[cfg(not(target_os = "macos"))]
        let _ = (id, back);
    }

    /// The page is at a new address: `Some` as a load reported it, `None`
    /// when the page said its address changed without loading — then WebKit
    /// is asked, rather than taking an address from the page. Kept for the
    /// address field, which takes it once nobody is typing in it — see
    /// [`Shell::browser_pane`]. Chromium always says where.
    #[cfg(target_os = "macos")]
    pub(crate) fn browser_loaded(
        &mut self,
        id: BrowserId,
        url: Option<String>,
        cx: &mut Context<Self>,
    ) {
        let Some(browser) = self.browsers.get_mut(&id) else {
            return;
        };
        if url.as_deref().is_some_and(|url| url != "about:blank") {
            browser.blank = false;
            #[cfg(not(feature = "chromium"))]
            {
                browser.unreachable = None;
            }
        }
        #[cfg(not(feature = "chromium"))]
        let url = match url {
            Some(url) => url,
            None => match browser.view.as_ref().and_then(|view| view.raw().url().ok()) {
                Some(url) => url,
                None => return,
            },
        };
        #[cfg(feature = "chromium")]
        let Some(url) = url else {
            return;
        };
        // The same address again — a page that rewrites its history as it
        // scrolls — changes nothing.
        if url.is_empty() || browser.page.as_ref().is_some_and(|(page, _)| *page == url) {
            return;
        }
        browser.page = Some((url, false));
        cx.notify();
    }

    fn reload_browser(&mut self, id: BrowserId, cx: &mut Context<Self>) {
        // Nothing loaded to reload: look the address up again.
        #[cfg(all(target_os = "macos", not(feature = "chromium")))]
        if self
            .browsers
            .get(&id)
            .is_some_and(|browser| browser.unreachable.is_some())
        {
            self.navigate_browser(id, cx);
            return;
        }

        #[cfg(all(target_os = "macos", not(feature = "chromium")))]
        if let Some(view) = self
            .browsers
            .get(&id)
            .and_then(|browser| browser.view.as_ref())
            && let Err(error) = view.raw().reload()
        {
            self.note = Some(format!("could not reload the browser: {error}").into());
        }

        // A reload is also what brings a crashed page's renderer back.
        #[cfg(feature = "chromium")]
        if let Some(browser) = self.browsers.get_mut(&id)
            && let Some(view) = browser.view.as_ref()
        {
            view.page().reload();
            if browser.chromium.crashed.take().is_some() {
                self.sync_browser_visibility(cx);
            }
        }

        #[cfg(not(target_os = "macos"))]
        let _ = (id, cx);
    }

    fn focus_browser_page(&self, id: BrowserId) {
        #[cfg(target_os = "macos")]
        if let Some(view) = self
            .browsers
            .get(&id)
            .and_then(|browser| browser.view.as_ref())
        {
            #[cfg(not(feature = "chromium"))]
            let _ = view.raw().focus();
            #[cfg(feature = "chromium")]
            view.page().focus(true);
        }

        #[cfg(not(target_os = "macos"))]
        let _ = id;
    }

    /// The browser tab in front, if the focused pane's active tab is one.
    pub(crate) fn active_browser_tab(&self) -> Option<BrowserId> {
        match self.space()?.active_tab()?.kind {
            TabKind::Browser(id) => Some(id),
            _ => None,
        }
    }

    /// Apply Edit menu history to editable content in the focused browser tab.
    pub(crate) fn browser_edit_history(&self, redo: bool) {
        #[cfg(target_os = "macos")]
        if let Some(view) = self
            .active_browser_tab()
            .and_then(|id| self.browsers.get(&id))
            .and_then(|browser| browser.view.as_ref())
        {
            #[cfg(not(feature = "chromium"))]
            {
                let command = if redo { "redo" } else { "undo" };
                let _ = view
                    .raw()
                    .evaluate_script(&format!("document.execCommand('{command}')"));
            }
            #[cfg(feature = "chromium")]
            view.page().edit(if redo {
                ket_chromium::Edit::Redo
            } else {
                ket_chromium::Edit::Undo
            });
        }

        #[cfg(not(target_os = "macos"))]
        let _ = redo;
    }

    /// Asks the page in browser `id` what is selected on it, and hands the
    /// text and the page's address to `done` once it answers. Nothing comes
    /// back when nothing is selected, or the page never answers.
    pub(crate) fn quote_browser_selection(
        &self,
        id: BrowserId,
        cx: &mut Context<Self>,
        done: impl FnOnce(&mut Shell, String, String, &mut Context<Shell>) + 'static,
    ) {
        #[cfg(all(target_os = "macos", not(feature = "chromium")))]
        {
            let Some(view) = self
                .browsers
                .get(&id)
                .and_then(|browser| browser.view.clone())
            else {
                return;
            };
            let raw = view.raw();
            let address = raw.url().unwrap_or_default();
            let (tell, told) = tokio::sync::oneshot::channel::<String>();
            // Wry's callback may be called more than once in principle; the
            // first answer is the one.
            let tell = std::sync::Mutex::new(Some(tell));
            let asked = raw.evaluate_script_with_callback(
                "window.getSelection ? String(window.getSelection()) : ''",
                move |answer| {
                    if let Some(tell) = tell.lock().ok().and_then(|mut tell| tell.take()) {
                        let _ = tell.send(answer);
                    }
                },
            );
            if asked.is_err() {
                return;
            }
            cx.spawn(async move |this: gpui::WeakEntity<Shell>, cx| {
                let Ok(answer) = told.await else {
                    return;
                };
                // The value comes back as JSON: a quoted string.
                let text = serde_json::from_str::<String>(&answer).unwrap_or(answer);
                if text.trim().is_empty() {
                    return;
                }
                let _ = this.update(cx, |shell, cx| {
                    done(shell, text, address, cx);
                    cx.notify();
                });
            })
            .detach();
        }

        #[cfg(feature = "chromium")]
        {
            use ket_chromium::protocol::js_protocol::runtime::EvaluateParams;

            let Some(browser) = self.browsers.get(&id) else {
                return;
            };
            let Some(view) = browser.view.as_ref() else {
                return;
            };
            let cdp = view.page().cdp();
            let address = browser.chromium.url.clone();
            cx.spawn(async move |this: gpui::WeakEntity<Shell>, cx| {
                let mut ask =
                    EvaluateParams::new("window.getSelection ? String(window.getSelection()) : ''");
                ask.return_by_value = Some(true);
                let Ok(answer) = cdp.call(ask).await else {
                    return;
                };
                let text = answer
                    .result
                    .value
                    .and_then(|value| value.as_str().map(str::to_owned))
                    .unwrap_or_default();
                if text.trim().is_empty() {
                    return;
                }
                let _ = this.update(cx, |shell, cx| {
                    done(shell, text, address, cx);
                    cx.notify();
                });
            })
            .detach();
        }

        #[cfg(not(target_os = "macos"))]
        let _ = (id, cx, done);
    }

    /// Takes the keyboard back from the page in browser `id`, for ket's own
    /// chrome.
    pub(crate) fn focus_browser_parent(&self, id: BrowserId) {
        #[cfg(target_os = "macos")]
        if let Some(view) = self
            .browsers
            .get(&id)
            .and_then(|browser| browser.view.as_ref())
        {
            view.release_keyboard();
        }

        #[cfg(not(target_os = "macos"))]
        let _ = id;
    }

    #[cfg(all(target_os = "macos", not(feature = "chromium")))]
    fn ensure_browser_view(&mut self, id: BrowserId, window: &mut Window, cx: &mut Context<Self>) {
        use raw_window_handle::HasWindowHandle as _;

        let needs_view = self
            .browsers
            .get(&id)
            .is_some_and(|browser| browser.view.is_none() && browser.error.is_none());
        if !needs_view {
            return;
        }

        // `Some` address from a load, `None` from the page's own history
        // calls — see `ADDRESS_WATCH`.
        let (loaded, mut loads) = tokio::sync::mpsc::unbounded_channel::<Option<String>>();
        let changed = loaded.clone();
        let result = window
            .window_handle()
            .map_err(|error| error.to_string())
            .and_then(|handle| {
                let url = self
                    .browsers
                    .get(&id)
                    .and_then(|browser| browser.initial.clone())
                    .unwrap_or_else(|| "about:blank".to_owned());
                wry::WebViewBuilder::new()
                    .with_url(url)
                    // Every load, the address it lands on: what the address
                    // field shows after a link, a redirect, back or forward.
                    .with_on_page_load_handler(move |_, url| {
                        let _ = loaded.send(Some(url));
                    })
                    // And the moves a load never reports: a web app changing
                    // its page in place. What the page sends is ignored — it
                    // only says to look; the address comes from WebKit.
                    .with_initialization_script(ADDRESS_WATCH)
                    .with_ipc_handler(move |_| {
                        let _ = changed.send(None);
                    })
                    .with_visible(false)
                    .with_incognito(true)
                    .with_accept_first_mouse(true)
                    .with_back_forward_navigation_gestures(true)
                    .build_as_child(&handle)
                    .map_err(|error| error.to_string())
            })
            .and_then(|raw| {
                // Into a slot of its own under gpui's view — see
                // `browser_view` for why not straight into it.
                let root = crate::window_drag::root_view(window)
                    .ok_or_else(|| "the window has no native view".to_owned())?;
                let main = objc2_foundation::MainThreadMarker::new()
                    .ok_or_else(|| "not on the main thread".to_owned())?;
                Ok(std::rc::Rc::new(NativeBrowser::new(raw, root, main)))
            });

        match result {
            Ok(view) => {
                let show = !self.browser_occluded()
                    && self
                        .active_browser_ids()
                        .into_iter()
                        .any(|active| active == id);
                if show {
                    view.show();
                } else {
                    view.hide();
                }
                // Ends when the page goes, which drops the handler's sender.
                let watch = cx.spawn(async move |this: gpui::WeakEntity<Shell>, cx| {
                    while let Some(url) = loads.recv().await {
                        if this
                            .update(cx, |shell, cx| shell.browser_loaded(id, url, cx))
                            .is_err()
                        {
                            return;
                        }
                    }
                });
                let initial = self.browsers.get_mut(&id).and_then(|browser| {
                    browser.view = Some(view);
                    browser.shown = show;
                    browser.loads = Some(watch);
                    browser.initial.clone()
                });
                // A tab opened on a link checks its host like a typed address.
                if let Some(url) = initial {
                    self.look_up_host(id, url, cx);
                }
            }
            Err(error) => {
                if let Some(browser) = self.browsers.get_mut(&id) {
                    browser.error = Some(format!("could not create the browser: {error}").into());
                }
            }
        }
    }

    /// Renders browser chrome and the native page surface.
    pub(crate) fn browser_pane(
        &mut self,
        id: BrowserId,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        #[cfg(all(target_os = "macos", not(feature = "chromium")))]
        self.ensure_browser_view(id, window, cx);
        #[cfg(feature = "chromium")]
        self.ensure_chromium(id, window, cx);
        // The same as `browser_key`'s, without waiting for a key: the field
        // stops showing a caret once the page has the keyboard.
        #[cfg(feature = "chromium")]
        if let Some(browser) = self.browsers.get(&id)
            && browser.address.read(cx).is_focused(window)
            && browser
                .view
                .as_ref()
                .is_some_and(|view| view.page_has_keyboard())
        {
            window.focus(&self.focus);
        }

        // The address field takes the page's latest address once nobody is
        // typing in it: a link clicked in the page changes what it shows.
        #[cfg(target_os = "macos")]
        if let Some(browser) = self.browsers.get_mut(&id)
            && let Some((url, shown)) = browser.page.as_mut()
            && !*shown
            && !browser.address.read(cx).is_focused(window)
        {
            *shown = true;
            let url = url.clone();
            browser.address.update(cx, |input, _| input.set_text(&url));
        }

        let Some(browser) = self.browsers.get(&id) else {
            return browser_message(&self.theme, "This browser tab is no longer available.");
        };
        let address = browser.address.clone();
        let error = browser.error.clone();
        #[cfg(target_os = "macos")]
        let view = browser.view.clone();
        // What the pane says in place of the page, when it has none to show.
        #[cfg(all(target_os = "macos", not(feature = "chromium")))]
        let notice = browser.unreachable.as_ref().map(|host| {
            (
                "This site can\u{2019}t be reached",
                format!("Check if there is a typo in {host}."),
            )
        });
        #[cfg(feature = "chromium")]
        let notice = browser.chromium.crashed.as_ref().map(|why| {
            (
                "This page stopped working",
                format!(
                    "{} Reload to start it again.",
                    crate::chromium::sentence(why)
                ),
            )
        });
        let (can_back, can_forward) = browser.history();
        let edited = browser.address_edited(cx);
        #[cfg(target_os = "macos")]
        let still = match &browser.still {
            Still::Settling(image, _) | Still::Shown(image) => Some(image.clone()),
            _ => None,
        };
        let theme = self.theme;

        let toolbar = div()
            .flex()
            .flex_none()
            .items_center()
            .gap(px(6.0))
            .h(px(42.0))
            .px(px(8.0))
            .bg(paint(theme.panel))
            .border_b_1()
            .border_color(paint(theme.border))
            .on_mouse_down(
                gpui::MouseButton::Left,
                cx.listener(move |this, _, _, _| this.focus_browser_parent(id)),
            )
            .child({
                let back = icon_button(("browser-back", id.0), Icon::ArrowLeft)
                    .bare()
                    .small()
                    .enabled(can_back)
                    .render(&theme);
                if can_back {
                    back.on_click(cx.listener(move |this, _, _, cx| {
                        this.browser_history(id, true);
                        cx.notify();
                    }))
                } else {
                    back
                }
            })
            .child({
                let forward = icon_button(("browser-forward", id.0), Icon::ArrowRight)
                    .bare()
                    .small()
                    .enabled(can_forward)
                    .render(&theme);
                if can_forward {
                    forward.on_click(cx.listener(move |this, _, _, cx| {
                        this.browser_history(id, false);
                        cx.notify();
                    }))
                } else {
                    forward
                }
            })
            .child(
                icon_button(("browser-reload", id.0), Icon::Refresh)
                    .bare()
                    .small()
                    .render(&theme)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.reload_browser(id, cx);
                        cx.notify();
                    })),
            )
            .child({
                // Go, as an arrow inside the field, once there is somewhere
                // new to go; Return does the same. Four pixels in from the
                // well's edge, as from its top and bottom.
                let style = Style::new(&theme, self.caret.visible).leading(Icon::Search);
                let style = if edited {
                    style.trailing(
                        div()
                            // A press here is the arrow's, not the field's
                            // caret placement under it.
                            .on_mouse_down(gpui::MouseButton::Left, |_, _, cx| {
                                cx.stop_propagation()
                            })
                            .mr(px(-6.0))
                            .child(
                                icon_button(("browser-go", id.0), Icon::ArrowRight)
                                    .dense()
                                    .sized(px(22.0), px(14.0))
                                    .primary()
                                    .render(&theme)
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.navigate_browser(id, cx);
                                        cx.notify();
                                    })),
                            ),
                    )
                } else {
                    style
                };
                text_field(
                    &address,
                    ("browser-address", id.0),
                    false,
                    style,
                    window,
                    cx,
                )
                .flex_1()
                .min_w_0()
                .h(px(30.0))
            });
        // A screenshot of the page to an agent, then Chromium's DevTools, in a
        // window of their own.
        #[cfg(feature = "chromium")]
        let toolbar = toolbar.child(self.chromium_capture_button(id, cx)).child(
            icon_button(("browser-devtools", id.0), Icon::Code)
                .bare()
                .small()
                .pressed(self.chromium_devtools_open(id))
                .render(&theme)
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.toggle_chromium_devtools(id);
                    cx.notify();
                })),
        );

        // A JavaScript dialog the page has open, shown in its place.
        #[cfg(feature = "chromium")]
        let dialog = self.chromium_dialog(id, window, cx);
        #[cfg(all(target_os = "macos", not(feature = "chromium")))]
        let dialog: Option<AnyElement> = None;

        #[cfg(target_os = "macos")]
        let body = match (view, error) {
            // The page stays in the tree while it is hidden behind its still,
            // so its slot keeps following the pane.
            (Some(view), _) => div()
                .relative()
                .flex()
                .flex_1()
                .overflow_hidden()
                .child({
                    let clicked = view.clone();
                    gpui::canvas(
                        move |bounds, _, _| view.place(bounds),
                        move |bounds, (), window, _| {
                            // A click beside the page — on ket's own chrome —
                            // takes the keyboard back from it.
                            window.on_mouse_event(move |event: &gpui::MouseDownEvent, _, _, _| {
                                if !bounds.contains(&event.position) {
                                    clicked.release_keyboard();
                                }
                            });
                        },
                    )
                    .size_full()
                })
                .children(still.map(|still| {
                    gpui::img(still)
                        .absolute()
                        .inset_0()
                        .size_full()
                        .object_fit(gpui::ObjectFit::Fill)
                }))
                .children(
                    notice.map(|(heading, detail)| page_notice(&theme, id, heading, detail, cx)),
                )
                .children(dialog)
                .into_any_element(),
            (None, Some(error)) => browser_message(&theme, error),
            (None, None) => browser_message(&theme, "Opening browser…"),
        };

        #[cfg(not(target_os = "macos"))]
        let body = {
            let _ = error;
            browser_message(
                &theme,
                "In-app browsing currently requires macOS. A Windows backend has not been chosen yet.",
            )
        };

        // The latest download, under the toolbar.
        #[cfg(feature = "chromium")]
        let download = self.chromium_download_banner(id, cx);
        #[cfg(not(feature = "chromium"))]
        let download: Option<AnyElement> = None;

        div()
            .flex()
            .flex_col()
            .flex_1()
            .overflow_hidden()
            .bg(paint(theme.surface))
            .child(toolbar)
            .children(download)
            .child(body)
            .into_any_element()
    }
}

/// Run in every page's main frame before its own scripts: tells ket the
/// address may have changed whenever the page moves through its history
/// without loading — `pushState`, `replaceState`, back and forward within
/// it, a new `#fragment`. It sends no address; ket asks WebKit for that.
#[cfg(all(target_os = "macos", not(feature = "chromium")))]
const ADDRESS_WATCH: &str = r#"(() => {
  const moved = () => {
    try { window.ipc.postMessage('address'); } catch (_) {}
  };
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name];
    history[name] = function (...args) {
      const result = original.apply(this, args);
      moved();
      return result;
    };
  }
  addEventListener('popstate', moved);
  addEventListener('hashchange', moved);
})();"#;

pub(crate) fn normalize_url(value: &str) -> String {
    let value = value.trim();
    if value.is_empty() {
        return "about:blank".to_owned();
    }
    if value.contains("://") || value.starts_with("about:") {
        value.to_owned()
    } else {
        format!("http://{value}")
    }
}

/// The host an address names, without its scheme, credentials or port.
/// `None` for an address with no host, such as `about:blank`.
#[cfg(all(target_os = "macos", not(feature = "chromium")))]
fn url_host(url: &str) -> Option<String> {
    let rest = url.split_once("://")?.1;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host = authority.rsplit('@').next()?;
    let host = match host.strip_prefix('[') {
        Some(v6) => v6.split(']').next()?,
        None => host.split(':').next()?,
    };
    (!host.is_empty()).then(|| host.to_owned())
}

/// What a browser pane shows in place of the page when it has none to show
/// — with WebKit, when the address entered names a host that does not exist;
/// with Chromium, when the page's renderer has ended — and a way to try
/// again.
#[cfg(target_os = "macos")]
fn page_notice(
    theme: &ket_core::theme::Theme,
    id: BrowserId,
    heading: &'static str,
    detail: String,
    cx: &mut Context<Shell>,
) -> AnyElement {
    div()
        .absolute()
        .inset_0()
        .flex()
        .flex_col()
        .justify_center()
        .items_start()
        .gap(px(12.0))
        .px(px(48.0))
        .bg(paint(theme.surface))
        .prose()
        .child(sized_icon(
            Icon::TriangleAlert,
            px(32.0),
            paint(theme.text.dim),
        ))
        .child(
            div()
                .text_size(TITLE)
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(paint(theme.text.primary))
                .child(heading),
        )
        .child(
            div()
                .text_size(px(13.0))
                .text_color(paint(theme.text.dim))
                .child(detail),
        )
        .child(
            // Secondary: the toolbar's Go is this surface's primary. A reload
            // looks a host up again that did not exist, and starts a crashed
            // page's renderer again.
            button(("browser-retry", id.0), "Reload")
                .leading(Icon::Refresh)
                .render(theme)
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.reload_browser(id, cx);
                    cx.notify();
                })),
        )
        .into_any_element()
}

fn browser_message(theme: &ket_core::theme::Theme, message: impl Into<SharedString>) -> AnyElement {
    div()
        .flex()
        .flex_1()
        .items_center()
        .justify_center()
        .px_6()
        .text_sm()
        .text_color(paint(theme.text.dim))
        .child(message.into())
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::{Keystroke, Modifiers, point};

    fn key(name: &str) -> KeyDownEvent {
        KeyDownEvent {
            keystroke: Keystroke {
                modifiers: Modifiers::default(),
                key: name.to_owned(),
                key_char: None,
            },
            is_held: false,
        }
    }

    #[test]
    fn copy_link_uses_full_uri_for_long_links() {
        let url =
            "https://example.com/a/long/path/to/a/page?query=keep-this-part#and-this-fragment";
        let mut link = LinkMenu::new(url.to_owned(), PaneId(1), point(px(10.0), px(10.0)));

        link.menu.key(&key("down"));
        link.menu.key(&key("down"));
        assert!(matches!(
            link.menu.key(&key("enter")),
            MenuKey::Run(LinkAction::Copy)
        ));

        assert_eq!(link.clipboard_item().text(), Some(url.to_owned()));
    }

    #[test]
    fn copy_link_keeps_non_http_uris() {
        let uri = "mailto:someone@example.com?subject=Hello%20World";
        let mut link = LinkMenu::new(uri.to_owned(), PaneId(1), point(px(10.0), px(10.0)));
        let typed = KeyDownEvent {
            keystroke: Keystroke {
                modifiers: Modifiers::default(),
                key: "c".to_owned(),
                key_char: Some("c".to_owned()),
            },
            is_held: false,
        };

        link.menu.key(&typed);
        assert!(matches!(
            link.menu.key(&key("enter")),
            MenuKey::Run(LinkAction::Copy)
        ));
        assert_eq!(link.clipboard_item().text(), Some(uri.to_owned()));
    }

    #[cfg(all(target_os = "macos", not(feature = "chromium")))]
    #[test]
    fn url_host_drops_scheme_credentials_port_and_path() {
        assert_eq!(
            url_host("http://example.com").as_deref(),
            Some("example.com")
        );
        assert_eq!(
            url_host("https://user:pw@example.com:8443/a?b#c").as_deref(),
            Some("example.com")
        );
        assert_eq!(
            url_host("http://localhost:3000/").as_deref(),
            Some("localhost")
        );
        assert_eq!(url_host("http://[::1]:8080/").as_deref(), Some("::1"));
        assert_eq!(url_host("about:blank"), None);
        assert_eq!(url_host("file:///tmp/a.html"), None);
    }
}
