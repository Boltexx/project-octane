<script lang="ts">
  import * as m from "$shared/i18n/messages";
  import {
    ArrowLeft02Icon,
    ArrowRight02Icon,
    BookmarkAdd02Icon,
    Cancel01Icon,
    Download01Icon,
    EllipsisIcon,
    IncognitoIcon,
    PuzzleIcon,
    Refresh01Icon,
    Shield01Icon,
    ShieldBanIcon,
    Alert02Icon,
    UserCircleIcon,
  } from "@hugeicons/core-free-icons";
  import { AddressField } from "$features/address";
  import { BookmarksBar } from "$features/bookmarks";
  import { PinnedExtensions } from "$features/extensions";
  import { DownloadStatus } from "$features/downloads";
  import { TabStrip } from "$features/tabs";
  import { StoreInstallRail } from "$features/webext";
  import { webext } from "$domain/webext";
  import { blocker, hiding, shieldPresentation } from "$domain/blocker";
  import { pageSite } from "$domain/site-data";
  import { HidingBar, loadProtectionBar } from "$features/blocker";
  import { surface } from "$domain/surface";
  import { tabs } from "$domain/tabs";
  import { commands } from "$shared/ipc/bindings";
  import { IS_MAC, IS_WINDOWS } from "$shared/platform";
  import { fullscreen } from "$shared/lib/fullscreen.svelte";
  import Icon from "$shared/ui/Icon";
  import IconButton from "$shared/ui/IconButton";
  import WindowControls from "$shared/ui/WindowControls";
  import type { Snippet } from "svelte";

  let {
    footer,
    splitting = false,
    onSelect = tabs.activate,
    oncancelSplit,
  }: {
    footer: Snippet;
    splitting?: boolean;
    onSelect?: (id: string) => void;
    oncancelSplit?: () => void;
  } = $props();
  let active = $derived(tabs.activeTab());
  let profile = $derived(tabs.profile());
  let privateProfile = $derived(profile?.kind === "incognito");
  let protection = $derived(blocker.status());
  let shield = $derived(shieldPresentation(protection));
  let internalPage = $derived(surface.currentPage() !== null);
  let isPage = $derived(
    !internalPage &&
      (active?.content ?? "web") === "web" &&
      active?.url !== null &&
      active?.url !== undefined,
  );
  let lights = $derived(IS_MAC && !fullscreen());

  // The tabs and blocker projections arrive independently. Never show or act
  // on a previous site's controls while the next page is catching up.
  let host = $derived(isPage ? pageSite(active?.url)?.host.replace(/\.+$/u, "") : null);
  let site = $derived.by(() => {
    const view = protection.site;
    return view &&
      host &&
      view.context.site === host &&
      view.context.tab === active?.id &&
      view.context.profile === profile?.id &&
      view.private_session === privateProfile
      ? view
      : null;
  });
  let locationKey = $derived(
    site && !splitting ? JSON.stringify([profile?.id, active?.id, active?.url]) : null,
  );
  let openedFor = $state<string | null>(null);
  let open = $derived(locationKey !== null && openedFor === locationKey);
  let trigger: HTMLElement | null = null;
  let stateLabel = $derived(
    !site
      ? "No site selected"
      : site.paused && protection.protection === "active"
        ? "Paused on this site"
        : shield.label,
  );
  $effect(() => {
    if (openedFor !== locationKey) openedFor = null;
    if (splitting || internalPage) hiding.finish();
  });

  function showProtection(event: MouseEvent) {
    if (hiding.isActive()) return hiding.finish();
    trigger = event.currentTarget as HTMLElement;
    openedFor = open ? null : locationKey;
    if (openedFor) void blocker.refresh();
  }

  function closeProtection() {
    openedFor = null;
    trigger?.focus({ preventScroll: true });
  }

  function openHistory(forward: boolean, anchor: DOMRect) {
    if (internalPage) return;
    const id = tabs.activeId();
    if (id !== null) void commands.historyMenuPopup(id, forward, anchor.left, anchor.bottom);
  }

  function back() {
    if (internalPage) void surface.close();
    else tabs.backActive();
  }

  function openChromeMenu(anchor: DOMRect) {
    tabs.openChromeMenu(anchor.left, anchor.bottom, isPage);
  }

  function openProfileMenu(anchor: DOMRect) {
    void commands.profileMenuPopup(anchor.left, anchor.bottom);
  }

  function addBookmark() {
    void commands.runCommand("bookmark.add").catch(() => {});
  }

  function openDownloads() {
    void surface.open("downloads");
  }

  function anchor(event: MouseEvent): DOMRect {
    return (event.currentTarget as HTMLElement).getBoundingClientRect();
  }
</script>

<header
  class="horizon-chrome"
  data-tauri-drag-region
  data-zephium-browser-chrome="topbar"
  aria-label={m.ui_navigation()}
>
  <div
    class="chrome-tabs-row"
    data-tauri-drag-region
    style:padding-inline-start={lights ? "var(--traffic-light-inset)" : "0px"}
    style:padding-inline-end={IS_WINDOWS ? "138px" : "8px"}
  >
    <TabStrip {onSelect} {splitting} />
  </div>

  <div class="chrome-toolbar" role="toolbar" aria-label={m.ui_navigation()}>
    <div class="chrome-navigation" role="group" aria-label={m.ui_navigation()}>
      <IconButton
        icon={ArrowLeft02Icon}
        label={m.ui_back()}
        shape="circle"
        buttonSize={30}
        size={17}
        disabled={!internalPage && active?.can_go_back !== true}
        onclick={back}
        onmenu={internalPage ? undefined : (rect) => openHistory(false, rect)}
      />
      <IconButton
        icon={ArrowRight02Icon}
        label={m.ui_forward()}
        shape="circle"
        buttonSize={30}
        size={17}
        disabled={internalPage || active?.can_go_forward !== true}
        onclick={tabs.forwardActive}
        onmenu={internalPage ? undefined : (rect) => openHistory(true, rect)}
      />
      <IconButton
        icon={Refresh01Icon}
        label={m.ui_reload()}
        shape="circle"
        buttonSize={30}
        size={17}
        disabled={internalPage || active === undefined}
        onclick={tabs.reloadActive}
      />
    </div>

    <div class="chrome-address">
      <AddressField topbar />
    </div>

    <IconButton
      icon={shield.tone === "warning"
        ? Alert02Icon
        : site?.paused || shield.blocked
          ? ShieldBanIcon
          : Shield01Icon}
      label={hiding.isActive() ? "Stop hiding elements" : `Ad & tracker protection · ${stateLabel}`}
      shape="circle"
      buttonSize={30}
      active={open || hiding.isActive()}
      disabled={!locationKey || !shield.visible}
      onclick={showProtection}
    />

    {#if !privateProfile && webext.isAvailable()}
      <div
        class="extension-controls"
        role="group"
        aria-label={m.webext_page_title()}
        data-extension-controls
      >
        <StoreInstallRail />
        {#if !internalPage}<PinnedExtensions />{/if}
        <IconButton
          icon={PuzzleIcon}
          label={m.webext_manage()}
          shape="circle"
          buttonSize={30}
          onclick={() => void surface.open("extensions")}
        />
      </div>
    {/if}

    {#if !privateProfile}<IconButton
        icon={BookmarkAdd02Icon}
        label={m.bookmarks_add_page()}
        shape="circle"
        buttonSize={30}
        disabled={!isPage}
        onclick={addBookmark}
      />{/if}

    <IconButton
      icon={Download01Icon}
      label={m.browser_downloads_title()}
      shape="circle"
      buttonSize={30}
      onclick={openDownloads}
    />

    <IconButton
      icon={EllipsisIcon}
      shape="circle"
      label={m.browser_menu_profile({
        profile: profile?.name ?? m.browse_profile_settings(),
      })}
      haspopup="menu"
      buttonSize={30}
      onclick={(event) => openChromeMenu(anchor(event))}
      onmenu={openChromeMenu}
    />
    <button
      type="button"
      class="profile-switcher"
      class:private-profile={privateProfile}
      title={profile?.name ?? m.profiles_list_label()}
      aria-label={profile
        ? `${m.profiles_list_label()} · ${profile.name}`
        : m.profiles_list_label()}
      aria-haspopup="menu"
      onclick={(event) => openProfileMenu(anchor(event))}
    >
      <Icon icon={privateProfile ? IncognitoIcon : UserCircleIcon} size={18} />
      <span class="profile-name">{profile?.name ?? m.browse_profile_settings()}</span>
    </button>
  </div>

  <div class="chrome-footer">
    {#if !open && !hiding.isActive()}{@render footer()}{/if}
    <HidingBar compact />
    {#if splitting}
      <div class="split-prompt">
        <span role="status">{m.choose_split()}</span>
        <IconButton
          icon={Cancel01Icon}
          label={m.action_cancel()}
          shape="circle"
          buttonSize={26}
          onclick={oncancelSplit}
        />
      </div>
    {:else if open && site && !hiding.isActive()}
      {#await loadProtectionBar() then { default: ProtectionBar }}
        <ProtectionBar
          {site}
          {stateLabel}
          loading={active?.loading === true}
          onclose={closeProtection}
        />
      {:catch}
        <span role="alert">{m.site_info_blocking_failed()}</span>
        <IconButton icon={Cancel01Icon} label={m.action_cancel()} onclick={closeProtection} />
      {/await}
    {:else if !privateProfile && !hiding.isActive()}
      <BookmarksBar profile={profile?.id ?? null} onmanage={() => void surface.open("bookmarks")} />
    {/if}
    {#if !IS_MAC && !IS_WINDOWS}<WindowControls />{/if}
  </div>
  {#if profile?.id}<DownloadStatus profile={profile.id} onopen={openDownloads} chrome />{/if}
</header>

<style>
  .horizon-chrome {
    position: relative;
    display: grid;
    flex: none;
    grid-template-rows: 32px 44px 36px auto;
    box-sizing: border-box;
    width: 100%;
    min-height: 112px;
    min-width: 0;
    overflow: visible;
    border-radius: 0 0 var(--radius-row) var(--radius-row);
    background: var(--color-surface);
    color: var(--color-text);
  }

  .chrome-tabs-row {
    display: flex;
    align-items: center;
    min-width: 0;
    background: var(--color-chrome);
  }

  .chrome-toolbar {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    padding-inline: 6px 8px;
  }

  .chrome-navigation {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
  }

  .chrome-address {
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 0;
    height: 40px;
    margin-inline: 4px;
  }

  .extension-controls {
    display: flex;
    flex: none;
    align-items: center;
    gap: 1px;
  }

  .profile-switcher {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 6px;
    min-inline-size: 30px;
    max-inline-size: min(16vw, 156px);
    block-size: 30px;
    margin-inline-start: 4px;
    padding-inline: 6px 11px;
    border: 0;
    border-radius: var(--radius-capsule);
    background: color-mix(in srgb, var(--color-accent) 9%, transparent);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-label);
    font-weight: 500;
    transition: background-color var(--motion-fast) var(--ease-out);
  }

  .private-profile {
    background: var(--color-soft-lilac-wash);
  }

  .profile-switcher:hover {
    background: var(--color-fill-active);
  }

  .profile-switcher:active {
    background: var(--color-fill-pressed);
  }

  .profile-switcher:focus-visible {
    outline: 2px solid var(--color-ring);
    outline-offset: 0;
  }

  .profile-switcher :global(svg) {
    flex: none;
  }

  .profile-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(.extension-controls .install) {
    width: 30px;
    height: 30px;
    margin: 0;
    border-radius: var(--radius-capsule);
    background: transparent;
    color: var(--color-label-secondary);
  }

  :global(.extension-controls .install:hover:not(:disabled)) {
    background: var(--row-hover);
  }

  .chrome-footer {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding-inline: 6px;
  }

  .split-prompt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex: 1;
    min-inline-size: 0;
    padding-inline: 12px 2px;
    gap: 6px;
    border-radius: var(--radius-capsule);
    background: var(--color-fill);
    font-size: var(--text-label);
    font-weight: 500;
    line-height: 16px;
  }

  .split-prompt span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(.chrome-address form) {
    flex: 1;
    width: 100%;
    min-width: 0;
    padding-block-end: 0;
  }

  :global(.chrome-footer .modes) {
    flex: none;
    width: min(220px, 45%);
  }

  :global(.chrome-footer .private-rail) {
    flex-direction: row;
    gap: 6px;
  }

  @media (width <= 780px) {
    .chrome-toolbar {
      gap: 2px;
      padding-inline: 4px;
    }

    .chrome-address {
      margin-inline: 0;
    }

    .profile-switcher {
      flex: none;
      justify-content: center;
      margin-inline-start: 0;
      padding-inline: 6px;
    }

    .profile-name {
      display: none;
    }
  }

  @media (forced-colors: active) {
    .horizon-chrome {
      outline: 1px solid CanvasText;
      outline-offset: -1px;
    }
  }
</style>
