<script lang="ts">
  import * as m from "$shared/i18n/messages";
  import { surface as browser } from "$domain/surface";
  import { tabs } from "$domain/tabs";
  import { loadDownloadsList } from "$features/downloads";
  import { loadBookmarksPanel } from "$features/bookmarks";
  import LazyView from "$shared/ui/LazyView";
  import IconButton from "$shared/ui/IconButton";
  import { ArrowLeft02Icon } from "@hugeicons/core-free-icons";
  let { kind }: { kind: "downloads" | "bookmarks" } = $props();
  let owner = $derived(tabs.profile());
</script>

<section class="library-shell" data-library={kind}>
  <header class="internal-toolbar">
    <IconButton
      icon={ArrowLeft02Icon}
      label={m.settings_back()}
      onclick={() => void browser.close()}
    />
    <h1>{kind === "bookmarks" ? m.tool_bookmarks() : m.browser_downloads_title()}</h1>
  </header>
  {#if kind === "bookmarks"}
    <div class="bookmark-content">
      {#if owner && owner.kind !== "incognito"}
        {#key owner.id}
          <LazyView
            loader={loadBookmarksPanel}
            loadingLabel={m.surface_loading()}
            failureLabel={m.surface_render_failed()}
            retryLabel={m.surface_retry()}
          >
            {#snippet children(Panel)}<Panel profile={owner.id} desktop />{/snippet}
          </LazyView>
        {/key}
      {:else}
        <p role="status">{m.bookmarks_unavailable()}</p>
      {/if}
    </div>
  {:else}
    <div class="library-content">
      <p>{m.browser_downloads_description()}</p>
      {#if tabs.profile()?.id}{#key tabs.profile()?.id}<LazyView
            loader={loadDownloadsList}
            loadingLabel={m.download_loading()}
            failureLabel={m.surface_render_failed()}
            retryLabel={m.surface_retry()}
            >{#snippet children(DownloadsList)}<DownloadsList
                profile={tabs.profile()!.id}
              />{/snippet}</LazyView
          >{/key}{/if}
    </div>
  {/if}
</section>

<style>
  .bookmark-content {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-block-size: 0;
    min-inline-size: 0;
    padding-inline: max(var(--library-gutter), calc((100% - var(--library-column)) / 2));
    padding-block: 4px 12px;
  }
</style>
