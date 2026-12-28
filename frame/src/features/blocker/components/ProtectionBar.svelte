<script lang="ts">
  import { onMount } from "svelte";
  import { Cancel01Icon, CursorPointer01Icon, Undo02Icon } from "@hugeicons/core-free-icons";
  import { blocker, blockerSites, hiding } from "$domain/blocker";
  import type { BlockerSiteView } from "$shared/ipc/bindings";
  import * as m from "$shared/i18n/messages";
  import Button from "$shared/ui/Button";
  import IconButton from "$shared/ui/IconButton";

  let {
    site,
    stateLabel,
    loading,
    onclose,
  }: {
    site: BlockerSiteView;
    stateLabel: string;
    loading: boolean;
    onclose: () => void;
  } = $props();
  let panel: HTMLElement;
  let status = $derived(blocker.status());
  let working = $state(false);
  let failure = $state("");
  let busy = $derived(
    working ||
      loading ||
      site.busy ||
      status.preference !== "authoritative" ||
      status.protection === "pending",
  );
  let last = $derived(site.hides.at(-1));
  onMount(() => panel.focus({ preventScroll: true }));

  function escape(event: KeyboardEvent) {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      onclose();
    }
  }

  async function change(action: () => Promise<boolean | blocker.BlockerMutationResult>) {
    if (busy) return;
    working = true;
    failure = "";
    try {
      const result = await action();
      if (
        result !== true &&
        result !== false &&
        (result.state === "pending" ||
          (result.state === "processed" &&
            result.disposition.outcome === "deferred" &&
            result.disposition.reason === "native_work_pending"))
      )
        return;
      if (
        result === false ||
        (result !== true &&
          (result.state !== "processed" ||
            !["applied", "no_op"].includes(result.disposition.outcome)))
      ) {
        failure = m.site_info_blocking_failed();
      }
    } finally {
      working = false;
    }
  }
</script>

<svelte:window onkeydown={escape} />

<!-- This shares the bookmarks row. A popover extending below the chrome
     would be obscured by the separate native page view on Windows. -->
<div class="protection" role="group" aria-label="Site protection" bind:this={panel} tabindex="-1">
  <span class="host" title={site.context.site}><bdi dir="ltr">{site.context.site}</bdi></span>
  <span class="state" class:warning={!!failure || status.protection === "degraded"} role="status">
    {site.private_session ? "Private · " : ""}{failure || stateLabel}
  </span>
  {#if status.desired_enabled === false}
    <Button
      disabled={busy || !status.can_enable}
      onclick={() => void change(() => blocker.setEnabled(true))}>Enable for profile</Button
    >
  {:else if status.applied_enabled && site.ready}
    {#if last}
      <IconButton
        icon={Undo02Icon}
        label={m.site_info_hidden_show({ name: last.label })}
        disabled={busy}
        onclick={() =>
          void change(() =>
            blockerSites.changeSite(site.context, { kind: "remove_hide", id: last!.id }),
          )}
      />
    {/if}
    {#if !site.paused}
      <IconButton
        icon={CursorPointer01Icon}
        label={m.site_info_hide_elements()}
        disabled={busy}
        onclick={() => void change(() => hiding.start(site.context))}
      />
    {/if}
    <Button
      disabled={busy}
      title="Applies to this host and reloads the tab"
      onclick={() => void change(() => blockerSites.setProtected(site.paused))}
    >
      {site.paused ? "Resume" : "Pause"} &amp; reload
    </Button>
  {:else if status.applied_enabled && !site.ready && !loading}
    <Button
      disabled={busy}
      onclick={() => void change(() => blockerSites.changeSite(site.context, { kind: "retry" }))}
      >{m.site_info_blocking_retry()}</Button
    >
  {:else if status.retryable && status.desired_generation}
    <Button
      disabled={busy}
      onclick={() => void change(() => blocker.retry(status.desired_generation!))}
      >Retry protection</Button
    >
  {/if}
  <IconButton icon={Cancel01Icon} label="Close site protection" onclick={onclose} />
</div>

<style>
  .protection {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding-inline: 10px 0;
    font-size: var(--text-label);
    outline: none;
  }

  .host {
    flex: 1;
    overflow: hidden;
    font-weight: 500;
    text-overflow: ellipsis;
    white-space: nowrap;
    direction: rtl;
  }

  .state {
    flex: none;
    color: var(--color-muted);
    font-size: var(--text-caption);
    white-space: nowrap;
  }

  .warning {
    color: var(--color-warning);
  }
</style>
