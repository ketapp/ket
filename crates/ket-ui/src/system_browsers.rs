//! The browsers besides the default one that a terminal link can open in,
//! each offered only where it is installed.
//!
//! Looked up through Launch Services each time the link menu opens, rather
//! than once at launch, so a browser installed or made the default since
//! shows up as it is now. The lookups are by bundle identifier and cheap.
//! The default browser is left out: "Open in Default Browser" already
//! opens it.

/// A browser the link menu may offer, by name and bundle identifier.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct SystemBrowser {
    /// What the menu calls it: "Open in {name}".
    pub(crate) name: &'static str,
    bundle_id: &'static str,
}

/// Every browser the link menu knows to offer, in the order it lists them.
const KNOWN: [SystemBrowser; 2] = [
    SystemBrowser {
        name: "Brave",
        bundle_id: "com.brave.Browser",
    },
    SystemBrowser {
        name: "Firefox",
        bundle_id: "org.mozilla.firefox",
    },
];

/// The known browsers installed here, less whichever one is the default.
#[cfg(target_os = "macos")]
pub(crate) fn installed() -> Vec<SystemBrowser> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSBundle, NSString, NSURL};

    let workspace = NSWorkspace::sharedWorkspace();
    let default = NSURL::URLWithString(&NSString::from_str("https://example.com"))
        .and_then(|page| workspace.URLForApplicationToOpenURL(&page))
        .and_then(|app| NSBundle::bundleWithURL(&app))
        .and_then(|bundle| bundle.bundleIdentifier())
        .map(|id| id.to_string());
    KNOWN
        .into_iter()
        .filter(|browser| default.as_deref() != Some(browser.bundle_id))
        .filter(|browser| {
            workspace
                .URLForApplicationWithBundleIdentifier(&NSString::from_str(browser.bundle_id))
                .is_some()
        })
        .collect()
}

/// Nothing to offer off macOS yet.
#[cfg(not(target_os = "macos"))]
pub(crate) fn installed() -> Vec<SystemBrowser> {
    Vec::new()
}

impl SystemBrowser {
    /// Opens `url` in this browser, whatever the default is.
    pub(crate) fn open(self, url: &str) {
        #[cfg(target_os = "macos")]
        if let Err(error) = std::process::Command::new("open")
            .args(["-b", self.bundle_id, url])
            .spawn()
        {
            tracing::warn!(%error, browser = self.name, "could not open the link");
        }
        #[cfg(not(target_os = "macos"))]
        let _ = url;
    }
}
