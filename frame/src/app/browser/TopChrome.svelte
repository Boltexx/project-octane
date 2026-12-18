<script lang="ts">
  import * as m from "$shared/i18n/messages";
  import {
    ArrowLeft02Icon,
    ArrowRight02Icon,
    BookmarkAdd02Icon,
    Download01Icon,
    EllipsisIcon,
    PuzzleIcon,
    Refresh01Icon,
    Shield01Icon,
    UserCircleIcon,
  } from "@hugeicons/core-free-icons";
  import { AddressField } from "$features/address";
  import { BookmarksBar } from "$features/bookmarks";
  import { PinnedExtensions } from "$features/extensions";
  import { DownloadStatus } from "$features/downloads";
  import { TabStrip } from "$features/tabs";
  import { StoreInstallRail } from "$features/webext";
  import { webext } from "$domain/webext";
  import { blocker } from "$domain/blocker";
  import { toggleSiteProtection } from "$features/blocker";
  import { surface } from "$domain/surface";
  import { tabs } from "$domain/tabs";
  import * as toolHost from "$session/tools.svelte";
  import { commands } from "$shared/ipc/bindings";
  import { IS_MAC, IS_WINDOWS } from "$shared/platform";
  import { fullscreen } from "$shared/lib/fullscreen.svelte";
  import Icon from "$shared/ui/Icon";
  import IconButton from "$shared/ui/IconButton";
  import WindowControls from "$shared/ui/WindowControls";
  import type { Snippet } from "svelte";

  let { footer }: { footer: Snippet } = $props();
  let active = $derived(tabs.activeTab());
  let profile = $derived(tabs.profile());
  let privateProfile = $derived(profile?.kind === "incognito");
  let protection = $derived(blocker.status());
  let site = $derived(protection.site);
  let isPage = $derived(
    surface.currentPage() === null &&
      (active?.content ?? "web") === "web" &&
      active?.url !== null &&
      active?.url !== undefined,
  );
  let lights = $derived(IS_MAC && !fullscreen());

  function openHistory(forward: boolean, anchor: DOMRect) {
    const id = tabs.activeId();
    if (id !== null) void commands.historyMenuPopup(id, forward, anchor.left, anchor.bottom);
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
    style:padding-inline-start={lights ? "var(--traffic-light-inset)" : "8px"}
    style:padding-inline-end={IS_WINDOWS ? "138px" : "8px"}
  >
    <TabStrip onSelect={tabs.activate} />
  </div>

  <div class="chrome-toolbar" role="toolbar" aria-label={m.ui_navigation()}>
    <div class="chrome-navigation" role="group" aria-label={m.ui_navigation()}>
      <IconButton
        icon={ArrowLeft02Icon}
        label={m.ui_back()}
        shape="rounded"
        buttonSize={28}
        size={16}
        disabled={active?.can_go_back !== true}
        onclick={tabs.backActive}
        onmenu={(rect) => openHistory(false, rect)}
      />
      <IconButton
        icon={ArrowRight02Icon}
        label={m.ui_forward()}
        shape="rounded"
        buttonSize={28}
        size={16}
        disabled={active?.can_go_forward !== true}
        onclick={tabs.forwardActive}
        onmenu={(rect) => openHistory(true, rect)}
      />
      <IconButton
        icon={Refresh01Icon}
        label={m.ui_reload()}
        shape="rounded"
        buttonSize={28}
        size={16}
        disabled={active === undefined}
        onclick={tabs.reloadActive}
      />
    </div>

    <div class="chrome-address">
      <AddressField />
    </div>

    <IconButton
      icon={Shield01Icon}
      label={m.site_info_blocking()}
      buttonSize={30}
      active={protection.applied_enabled === true && site?.paused === false}
      disabled={!isPage || !site?.ready || site.busy || protection.applied_enabled !== true}
      onclick={() => void toggleSiteProtection()}
    />

    {#if !privateProfile && webext.isAvailable()}
      <div
        class="extension-controls"
        role="group"
        aria-label={m.webext_page_title()}
        data-extension-controls
      >
        <StoreInstallRail />
        <PinnedExtensions />
        <IconButton
          icon={PuzzleIcon}
          label={m.webext_manage()}
          buttonSize={30}
          onclick={() => void surface.open("extensions")}
        />
      </div>
    {/if}

    {#if !privateProfile}<IconButton
        icon={BookmarkAdd02Icon}
        label={m.bookmarks_add_page()}
        buttonSize={30}
        disabled={!isPage}
        onclick={addBookmark}
      />{/if}

    <IconButton
      icon={Download01Icon}
      label={m.browser_downloads_title()}
      buttonSize={30}
      onclick={() => toolHost.open("downloads")}
    />

    <IconButton
      icon={EllipsisIcon}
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
      title={m.profiles_list_label()}
      aria-label={profile
        ? `${m.profiles_list_label()} · ${profile.name}`
        : m.profiles_list_label()}
      aria-haspopup="menu"
      onclick={(event) => openProfileMenu(anchor(event))}
    >
      <Icon icon={UserCircleIcon} size={17} />
      <span>{profile?.name ?? m.browse_profile_settings()}</span>
    </button>
  </div>

  <div class="chrome-footer">
    {@render footer()}
    {#if !privateProfile}<BookmarksBar profile={profile?.id ?? null} />{/if}
    {#if !IS_MAC && !IS_WINDOWS}<WindowControls />{/if}
  </div>
  {#if profile?.id}<DownloadStatus
      profile={profile.id}
      onopen={() => toolHost.open("downloads")}
      chrome
    />{/if}
</header>

<style>
  .horizon-chrome {
    position: relative;
    display: grid;
    flex: none;
    grid-template-rows: 32px 40px 32px auto;
    gap: 4px;
    box-sizing: border-box;
    width: 100%;
    min-height: 112px;
    min-width: 0;
    overflow: visible;
    border-radius: var(--content-radius);
    background: var(--color-chrome);
    color: var(--color-text);
  }

  .chrome-tabs-row {
    display: flex;
    align-items: center;
    min-width: 0;
  }

  .chrome-toolbar {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    padding-inline: 4px;
  }

  .chrome-navigation {
    display: flex;
    flex: none;
    align-items: center;
    gap: 1px;
  }

  .chrome-address {
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 0;
    height: 40px;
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
    min-inline-size: 34px;
    max-inline-size: 156px;
    block-size: 30px;
    padding-inline: 8px;
    border: 0;
    border-radius: var(--radius-inset);
    background: var(--color-fill);
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-label);
  }

  .profile-switcher:hover {
    background: var(--row-hover);
  }

  .profile-switcher :global(svg) {
    flex: none;
  }

  .profile-switcher span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(.extension-controls .install) {
    width: 30px;
    height: 30px;
    margin: 0;
    border-radius: var(--radius-inset);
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

  :global(.chrome-address form) {
    flex: 1;
    width: 100%;
    min-width: 0;
    padding-block-end: 0;
  }

  :global(.chrome-address .address-field) {
    height: 34px;
    border-radius: var(--radius-capsule);
  }

  :global(.chrome-footer .modes) {
    flex: none;
    width: min(220px, 45%);
  }

  :global(.chrome-footer .private-rail) {
    flex-direction: row;
    gap: 6px;
  }

  @media (forced-colors: active) {
    .horizon-chrome {
      border: 1px solid CanvasText;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .horizon-chrome {
      scroll-behavior: auto;
    }
  }
</style>
