<script lang="ts">
  import { onMount } from "svelte";
  import { blocker } from "$domain/blocker";
  import { tabs } from "$domain/tabs";
  import { commands, type BlockerStatsView } from "$shared/ipc/bindings";
  import SettingsGroup from "$shared/ui/SettingsGroup";
  import SettingsRow from "$shared/ui/SettingsRow";
  import Switch from "$shared/ui/Switch";
  import Button from "$shared/ui/Button";

  let status = $derived(blocker.status());
  let regular = $derived.by(() => {
    const profile = tabs.profile();
    return profile?.kind === "default" || profile?.kind === "named" ? profile.id : null;
  });
  let counts = $state.raw<BlockerStatsView | null>(null);
  $effect(() => {
    const owner = regular;
    counts = null;
    if (!owner) return;
    let active = true;
    void commands.blockerStats(owner).then(
      (result) => {
        if (active && result.status === "ok") counts = result.data;
      },
      () => {},
    );
    return () => {
      active = false;
    };
  });
  let lists = $derived.by(() => {
    const source = status.source_installed_provenance;
    const details = [];
    if (source === "release_bundle") details.push("Using built-in lists.");
    if (source === "official_https") details.push("Using downloaded lists.");
    if (status.applied_enabled && status.applied_coverage)
      details.push(
        `${status.applied_coverage.blocking_rule_entries.toLocaleString()} blocking rules installed.`,
      );
    if (status.source_phase === "failed")
      details.push("The last update failed. Check again to retry.");
    else if (status.source_phase === "clock_unsafe")
      details.push("Check your system clock before updating.");
    else if (status.source_activation_pending)
      details.push("New lists are waiting for activation.");
    else if (status.source_package_stale || status.source_refresh_due)
      details.push("An update check is due.");
    return details.join(" ");
  });
  let busy = $state(false);
  let message = $state("");
  let standing = $derived(
    status.protection === "pending"
      ? "Protection starting… You can keep browsing."
      : status.protection === "active"
        ? "Protection is active."
        : status.protection === "disabled"
          ? "Protection is off for this profile."
          : "Protection needs attention. The last working rules are retained when available.",
  );
  onMount(() => {
    void blocker.refresh();
  });
  async function change(action: () => Promise<blocker.BlockerMutationResult>) {
    if (busy) return;
    busy = true;
    message = "";
    try {
      const result = await action();
      if (result.state === "pending") message = "The change is still being applied.";
      else if (
        result.state !== "processed" ||
        !["applied", "no_op"].includes(result.disposition.outcome)
      )
        message = "Could not confirm this change. Check the status or retry.";
    } finally {
      busy = false;
    }
  }
</script>

<SettingsGroup
  title="Ad & tracker protection"
  description="Use the shield beside the address bar to pause blocking or hide an element on a single site."
>
  <SettingsRow title="Block ads and trackers" description={standing} settingId="privacy.blocking">
    <Switch
      label="Block ads and trackers"
      labelHidden
      checked={status.desired_enabled === true}
      disabled={busy ||
        status.preference !== "authoritative" ||
        status.protection === "pending" ||
        (status.desired_enabled !== true && !status.can_enable)}
      onchange={(enabled) => void change(() => blocker.setEnabled(enabled))}
    />
  </SettingsRow>
  {#if regular && counts && (counts.today !== null || counts.last7Days !== null)}
    <SettingsRow title="Blocked requests" description="Across all sites in this profile">
      <div class="counts">
        {#if counts.today !== null}<span
            >Today <strong>{counts.today.toLocaleString()}</strong></span
          >{/if}
        {#if counts.last7Days !== null}<span
            >Last 7 days <strong>{counts.last7Days.toLocaleString()}</strong></span
          >{/if}
      </div>
    </SettingsRow>
  {/if}
  <SettingsRow
    title="Filter lists"
    description={`EasyList, EasyPrivacy, uBlock Origin filters and quick fixes. ${lists}`}
  >
    <Button
      disabled={busy || !status.can_refresh_sources}
      onclick={() => void change(blocker.refreshSources)}
      >{status.source_phase === "refreshing" ? "Updating…" : "Check for updates"}</Button
    >
  </SettingsRow>
  {#if status.retryable && status.desired_generation}
    <SettingsRow
      title="Retry protection"
      description="Retry preparing the current rules without interrupting browsing."
      ><Button
        disabled={busy}
        onclick={() => {
          if (status.desired_generation)
            void change(() => blocker.retry(status.desired_generation!));
        }}>Retry</Button
      ></SettingsRow
    >
  {/if}
  {#if message}<p class="feedback" role="status">{message}</p>{/if}
</SettingsGroup>

<style>
  .counts {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px 16px;
    color: var(--color-muted);
    font-size: var(--text-label);
    font-variant-numeric: tabular-nums;
  }

  .counts strong {
    margin-inline-start: 4px;
    color: var(--color-text);
    font-weight: 600;
  }

  .feedback {
    margin: 12px 18px;
    color: var(--color-muted);
    font-size: var(--text-body);
  }
</style>
