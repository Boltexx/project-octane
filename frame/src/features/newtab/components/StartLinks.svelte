<script lang="ts">
  import {
    Bookmark02Icon,
    Download01Icon,
    HistoryIcon,
    PuzzleIcon,
    UserCircleIcon,
  } from "@hugeicons/core-free-icons";
  import { surface } from "$domain/surface";
  import { webext } from "$domain/webext";
  import * as notices from "$session/notice.svelte";
  import * as m from "$shared/i18n/messages";
  import { commands } from "$shared/ipc/bindings";
  import Icon from "$shared/ui/Icon";

  async function profiles(event: MouseEvent) {
    const anchor = (event.currentTarget as HTMLButtonElement).getBoundingClientRect();
    try {
      if (await commands.profileMenuPopup(anchor.left, anchor.bottom)) return;
    } catch {
      // The window may have disappeared while its menu was being prepared.
    }
    notices.show(m.surface_render_failed(), "data");
  }
</script>

<button type="button" onclick={() => void surface.open("history")}>
  <Icon icon={HistoryIcon} size={19} />
  <span>{m.browser_history_title()}</span>
</button>
<button type="button" onclick={() => void surface.open("downloads")}>
  <Icon icon={Download01Icon} size={19} />
  <span>{m.browser_downloads_title()}</span>
</button>
<button type="button" onclick={() => void surface.open("bookmarks")}>
  <Icon icon={Bookmark02Icon} size={19} />
  <span>{m.tool_bookmarks()}</span>
</button>
{#if webext.isAvailable()}
  <button type="button" onclick={() => void surface.open("extensions")}>
    <Icon icon={PuzzleIcon} size={19} />
    <span>{m.webext_page_title()}</span>
  </button>
{/if}
<button type="button" aria-haspopup="menu" onclick={profiles}>
  <Icon icon={UserCircleIcon} size={19} />
  <span>{m.profiles_list_label()}</span>
</button>

<style>
  button {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 7px;
    min-inline-size: 0;
    inline-size: 106px;
    padding: 10px 6px;
    color: var(--shortcut-ink);
    border-radius: var(--radius-control);
    font-size: 12px;
    font-weight: 550;
    line-height: 16px;
    transition: background-color var(--motion-fast) var(--ease-out);
  }

  button :global(svg) {
    box-sizing: content-box;
    padding: 11px;
    border-radius: var(--radius-capsule);
    background: var(--sky-card);
    box-shadow: inset 0 0 0 1px var(--sky-card-rim);
    transition: transform var(--motion-base) var(--ease-emphasized);
  }

  button:hover,
  button:focus-visible {
    background: var(--disc-fill);
  }

  button:is(:hover, :focus-visible) :global(svg) {
    transform: translateY(-2px);
  }

  button:active :global(svg) {
    transform: scale(0.94);
  }

  button:focus-visible {
    outline: 2px solid currentcolor;
    outline-offset: 1px;
  }

  span {
    padding-inline: 6px;
    border-radius: var(--radius-capsule);
    background: var(--sky-card);
    max-inline-size: 100%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  @media (prefers-reduced-motion: reduce) {
    button,
    button:is(:hover, :focus-visible, :active) :global(svg) {
      transition: none;
      transform: none;
    }
  }

  :global(:root[data-reduce-motion="true"]) button :global(svg) {
    transition: none;
    transform: none;
  }
</style>
