use super::*;
use crate::BrowserPage;
use std::time::{Duration, Instant};

fn ready() -> (Shell, Arc<FakeEngine>, ProfileId) {
    let (mut shell, engine, _) = setup();
    shell.handle(Command::Bootstrap);
    shell.handle(Command::SetWindowFocused(true));
    let profile = shell.windows.focused().unwrap().profile;
    (shell, engine, profile)
}

fn context(shell: &mut Shell, expected_profile: ProfileId) -> Option<usize> {
    let (reply, result) = sync_channel(1);
    shell.handle(Command::AutomationContext {
        expected_profile,
        reply,
    });
    result.try_recv().unwrap()
}

fn open(shell: &mut Shell, expected_profile: ProfileId, urls: &[&str]) -> Option<usize> {
    let (reply, result) = sync_channel(1);
    shell.handle(Command::AutomationOpen {
        expected_profile,
        urls: urls.iter().map(|s| s.to_string()).collect(),
        valid_until: Instant::now() + Duration::from_secs(5),
        reply,
    });
    result.try_recv().unwrap()
}

#[test]
fn expired_approval_does_not_open_a_delayed_batch() {
    let (mut shell, engine, expected_profile) = ready();
    let before = engine.calls();
    let (reply, result) = sync_channel(1);
    shell.handle(Command::AutomationOpen {
        expected_profile,
        urls: vec!["https://expired.example/".into()],
        valid_until: Instant::now(),
        reply,
    });
    assert_eq!(result.try_recv().unwrap(), None);
    assert_eq!(context(&mut shell, expected_profile), Some(1));
    assert_eq!(engine.calls(), before);
}

fn denied(shell: &mut Shell, profile: ProfileId) {
    assert_eq!(context(shell, profile), None);
    assert_eq!(open(shell, profile, &["https://denied.example/"]), None);
}

#[test]
fn settings_opens_fresh_background_tabs_in_order_without_a_deferred_return() {
    let (mut shell, engine, profile) = ready();
    let selected = shell.windows.focused().unwrap().active;
    let space = shell.windows.focused().unwrap().space;
    shell.handle(Command::ShowBrowserPage(Some(BrowserPage::Settings)));
    assert_eq!(context(&mut shell, profile), Some(1));
    assert_eq!(open(&mut shell, profile, &[]), Some(0));
    let urls = [
        "https://first.example/",
        "https://second.example/",
        "https://first.example/",
    ];
    assert_eq!(open(&mut shell, profile, &urls), Some(3));
    assert_eq!(context(&mut shell, profile), Some(4));
    assert_eq!(shell.windows.focused().unwrap().active, selected);
    assert_eq!(shell.active_browser_page(), Some(BrowserPage::Settings));
    assert!(shell.browser_after_return.is_none() && shell.browser_return.is_none());
    let tabs = shell.regular_tabs(space);
    for (id, url) in tabs[1..].iter().copied().zip(urls) {
        assert_eq!(shell.profile_of_item(id), Some(profile));
        assert!(engine
            .calls()
            .contains(&format!("create {id} {url} [default]")));
    }
}

#[test]
fn rejected_native_views_are_removed_and_do_not_count_as_opened() {
    let (mut shell, engine, profile) = ready();
    shell.handle(Command::ShowBrowserPage(Some(BrowserPage::Settings)));
    engine
        .reject_create_dispatch
        .store(true, std::sync::atomic::Ordering::Release);
    assert_eq!(
        open(
            &mut shell,
            profile,
            &["https://one.example/", "https://two.example/"]
        ),
        Some(0)
    );
    assert_eq!(context(&mut shell, profile), Some(1));
    assert_eq!(shell.active_browser_page(), Some(BrowserPage::Settings));
}

#[test]
fn settings_context_and_open_are_fifo_through_the_live_actor() {
    let (handle, expected_profile, _, active) = started(Arc::new(FakeStore::default()));
    assert!(handle.dispatch(Command::SetWindowFocused(true)));
    assert!(handle.dispatch(Command::ShowBrowserPage(Some(BrowserPage::Settings))));
    let timeout = std::time::Duration::from_secs(3);
    let (reply, count) = sync_channel(1);
    assert!(handle.dispatch(Command::AutomationContext {
        expected_profile,
        reply
    }));
    assert_eq!(count.recv_timeout(timeout).unwrap(), Some(1));
    let (reply, opened) = sync_channel(1);
    assert!(handle.dispatch(Command::AutomationOpen {
        expected_profile,
        urls: vec!["https://one.example/".into(), "https://two.example/".into()],
        valid_until: Instant::now() + timeout,
        reply,
    }));
    assert_eq!(opened.recv_timeout(timeout).unwrap(), Some(2));
    let tabs = handle
        .window_tabs(expected_profile)
        .recv_timeout(timeout)
        .unwrap();
    assert_eq!(tabs.len(), 3);
    assert_eq!(tabs[0].id, active);
}

#[test]
fn a_profile_change_or_private_window_invalidates_the_review() {
    let (mut shell, engine, profile) = ready();
    let other = add_inactive_named_profile(&mut shell, 47_100);
    assert_eq!(context(&mut shell, profile), Some(1));
    shell.handle(Command::SwitchProfile(other));
    assert_eq!(context(&mut shell, other), Some(1));
    denied(&mut shell, profile);
    assert_eq!(context(&mut shell, other), Some(1));
    shell.handle(Command::Run("window.newPrivate".into()));
    let private = shell.windows.focused().unwrap().profile;
    assert!(shell.incognito_profile(private));
    denied(&mut shell, private);
    denied(&mut shell, other);
    assert!(shell.private_shown());
    assert!(!engine
        .calls()
        .iter()
        .any(|call| call.contains("denied.example")));
}

#[test]
fn focus_loss_other_browser_pages_and_deletion_refuse_both_commands() {
    let (mut shell, engine, profile) = ready();
    shell.handle(Command::SetWindowFocused(false));
    denied(&mut shell, profile);
    shell.handle(Command::SetWindowFocused(true));
    shell.handle(Command::SetWindowVisible(false));
    denied(&mut shell, profile);
    shell.handle(Command::SetWindowVisible(true));
    let window = shell.windows.focused().unwrap().id;
    shell.browser_page = Some((window, BrowserPage::Work));
    denied(&mut shell, profile);
    shell.browser_page = None;
    shell.profile_deletion.states.insert(
        profile,
        ProfileDeletionState::new(ProfileDeletionPhase::AwaitingAuthorization, None, 0),
    );
    denied(&mut shell, profile);
    assert!(shell.browser_after_return.is_none() && shell.browser_return.is_none());
    assert!(!engine
        .calls()
        .iter()
        .any(|call| call.contains("denied.example")));
}

#[test]
fn admission_is_https_only_and_validates_the_whole_batch_before_navigating() {
    let (mut shell, engine, profile) = ready();
    let before = engine.calls();
    let valid = "https://first.example/";
    assert_eq!(
        automation_url("HTTPS://FIRST.EXAMPLE:443").as_deref(),
        Some(valid)
    );
    for invalid in [
        "first.example",
        "https:first.example",
        "https:///first.example",
        "http://first.example",
        "file:///test",
        "javascript:alert(1)",
        "data:,hello",
        "about:blank",
        "mailto:person@example.com",
        "https://tauri.localhost/",
        "https://tauri.localhost./",
        "https://IPC.localhost:443/",
        "https://asset%2Elocalhost/",
        "https://zephium-onboarding.localhost/",
        "https://@first.example/",
        "https://user:pass@first.example/",
        "https://first.example\\x",
        "https://first.example/\n",
        "https://first.example/\0x",
        &format!("{valid}{}", "a".repeat(2048)),
        &format!("{valid}{}", "é".repeat(500)),
    ] {
        assert_eq!(automation_url(invalid), None);
        assert_eq!(open(&mut shell, profile, &[valid, invalid]), None);
    }
    assert_eq!(open(&mut shell, profile, &[valid; 13]), None);
    assert_eq!(engine.calls(), before);
    assert_eq!(context(&mut shell, profile), Some(1));
    assert_eq!(open(&mut shell, profile, &[valid; 12]), Some(12));
}

#[test]
fn a_partial_reservation_is_rolled_back_at_the_session_limit() {
    let (mut shell, engine, profile) = ready();
    let space = shell.windows.focused().unwrap().space;
    let placement = Placement::Space {
        space,
        section: SpaceSection::Today,
    };
    for _ in 1..session::MAX_SESSION_ITEMS - 1 {
        assert!(shell.items.insert_tab(ItemId::generate(), placement));
    }
    let before = shell.regular_tabs(space);
    let calls = engine.calls();
    assert_eq!(
        open(
            &mut shell,
            profile,
            &["https://one.example/", "https://two.example/"]
        ),
        None
    );
    assert_eq!(shell.regular_tabs(space), before);
    assert_eq!(engine.calls(), calls);
}
