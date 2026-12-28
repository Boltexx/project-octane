<script lang="ts">
  import { onMount } from "svelte";
  import * as m from "$shared/i18n/messages";
  import { commands, type AboutInfo } from "$shared/ipc/bindings";
  import { preferences } from "$domain/preferences";
  import { runtime } from "$domain/runtime";
  import { tabs } from "$domain/tabs";
  import { systemUpdateTarget, updates } from "$domain/updates";
  import { IS_MAC, IS_WINDOWS } from "$shared/platform";
  import { keymap } from "$domain/keymap";
  import * as notices from "$session/notice.svelte";
  import SettingsGroup from "$shared/ui/SettingsGroup";
  import SettingsRow from "$shared/ui/SettingsRow";
  import Button from "$shared/ui/Button";
  import AboutLinks from "../about/AboutLinks.svelte";
  import PreferenceSwitch from "../PreferenceSwitch.svelte";

  let about = $state<AboutInfo | null>(null);
  let confirming = $state(false);
  let resetting = $state(false);
  let outcome = $state<"done" | "failed" | null>(null);
  let report = $state<string | null>(null);
  let reviewing = $state(false);
  let reading = $state<"copy" | "review" | null>(null);
  let copyOutcome = $state<"failed" | "blocked" | null>(null);

  onMount(() => {
    let live = true;
    void updates.refresh();
    void commands
      .aboutInfo()
      .then((info) => {
        if (live) about = info;
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  });

  let platform = $derived(about ? m.about_platform({ os: about.os, arch: about.arch }) : "");

  let update = $derived(updates.status());
  const privateWindow = $derived(tabs.profile()?.kind === "incognito");
  let updatable = $derived(!privateWindow && update.state !== "unavailable");
  let online = $state(navigator.onLine);
  let installer: HTMLDialogElement;
  let requested = $state<string | null>(null);
  let refused = $state<string | null>(null);
  const uid = $props.id();
  const ready = $derived(updatable && update.state === "ready" ? update.version : null);
  $effect(() => {
    if (requested !== null && requested !== ready && installer.open) installer.close();
  });

  function reviewUpdate() {
    if (!ready || updates.pendingRelaunch()) return;
    if (!IS_WINDOWS) {
      void updates.relaunch();
      return;
    }
    refused = null;
    requested = ready;
    installer.showModal();
  }

  async function install() {
    const version = requested;
    installer.close();
    if (!version || version !== ready || updates.pendingRelaunch()) return;
    if (!(await updates.relaunch()) && ready === version) refused = version;
  }

  let updateLine = $derived.by(() => {
    if (privateWindow) return m.update_private();
    if (!online && ["idle", "upToDate", "failed"].includes(update.state)) return m.update_offline();
    switch (update.state) {
      case "unavailable":
        return IS_WINDOWS ? m.update_windows_unavailable() : m.update_status_unavailable();
      case "idle":
        return IS_WINDOWS ? m.update_windows_idle() : m.pref_about_updates_help();
      case "checking":
        return m.update_status_checking();
      case "upToDate":
        return m.update_status_current();
      case "downloading":
        return m.update_status_downloading();
      case "ready":
        if (update.retry_reason) return update.retry_reason;
        if (refused === update.version) return m.update_rejected();
        return IS_WINDOWS
          ? m.update_windows_ready({ version: update.version })
          : m.update_status_ready({ version: update.version });
      case "manualInstall":
        return m.update_status_manual({ version: update.version });
      case "installing":
        return m.update_installing();
      case "failed":
        return IS_WINDOWS ? m.update_windows_failed() : m.update_status_failed();
    }
  });
  let security = $derived(
    updatable ? systemUpdateTarget(runtime.status().security_advisories) : null,
  );

  const readReport = () => commands.diagnosticsReport().catch(() => null);

  /** The clipboard is written inside the click, with the text still to come:
   *  WebKit refuses a write that waits for the native read first. */
  async function copyDiagnostics() {
    reading = "copy";
    copyOutcome = null;
    const read = readReport();
    let copied = false;
    try {
      const plain = read.then((text) => {
        if (text === null) throw new Error("unavailable");
        return new Blob([text], { type: "text/plain" });
      });
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": plain })]);
      copied = true;
    } catch {
      // Tried again below, as text, once the report is in hand.
    }
    const text = await read;
    reading = null;
    if (text === null) {
      copyOutcome = "failed";
      return;
    }
    report = text;
    if (!copied) {
      copied = await navigator.clipboard.writeText(text).then(
        () => true,
        () => false,
      );
    }
    if (copied) {
      notices.show(m.about_diagnostics_copied());
    } else {
      copyOutcome = "blocked";
      reviewing = true;
    }
  }

  async function toggleReview() {
    if (reviewing) {
      reviewing = false;
      return;
    }
    reading = "review";
    copyOutcome = null;
    const text = await readReport();
    reading = null;
    if (text === null) {
      copyOutcome = "failed";
      return;
    }
    report = text;
    reviewing = true;
  }

  async function reset() {
    resetting = true;
    outcome = null;
    const settled = await preferences.resetAll();
    const shortcuts = await keymap.reset(null);
    resetting = false;
    confirming = false;
    outcome = settled && shortcuts ? "done" : "failed";
  }
</script>

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} />

<dialog
  class="settings-modal"
  bind:this={installer}
  aria-labelledby={`${uid}-title`}
  aria-describedby={`${uid}-detail`}
  onclose={() => (requested = null)}
>
  <h2 id={`${uid}-title`}>{m.update_windows_title({ version: requested ?? "" })}</h2>
  <p id={`${uid}-detail`}>{m.update_windows_detail()}</p>
  <div class="actions">
    <Button onclick={() => installer.close()}>{m.action_cancel()}</Button>
    <Button variant="primary" onclick={() => void install()}>{m.update_windows_confirm()}</Button>
  </div>
</dialog>
<header class="settings-about hero">
  <img class="brand-icon" src="/edenium-icon@2x.png" alt="" />
  <div class="identity">
    <span class="octane-wordmark" role="img" aria-label="Octane Browser">OCTANE BROWSER</span>
    <p class="meta">
      <span class="version">{about ? m.about_version({ version: about.version }) : ""}</span>
    </p>
    <p class="platform">{platform}</p>
  </div>
  <AboutLinks />
</header>
<SettingsGroup title={m.about_group_software()}>
  <SettingsRow settingId="about.updates" title={m.pref_about_updates()} description={updateLine}>
    {#if updatable && (update.state === "ready" || update.state === "installing")}
      <Button
        size="compact"
        variant="primary"
        pending={update.state === "installing" || updates.pendingRelaunch()}
        onclick={reviewUpdate}
        >{IS_WINDOWS ? m.update_windows_install() : m.update_relaunch()}</Button
      >
    {:else if updatable && update.state !== "manualInstall"}
      <Button
        size="compact"
        disabled={!online}
        pending={update.state === "checking" || update.state === "downloading"}
        onclick={() => void updates.check()}>{m.update_check_now()}</Button
      >
    {/if}
  </SettingsRow>
  {#if updatable}<PreferenceSwitch id="updates.auto-check" preference="updates.auto-check" />{/if}
  {#if security}
    <SettingsRow
      title={security === "browser_runtime"
        ? m.update_webview_title()
        : IS_MAC
          ? m.update_security_mac_title()
          : m.update_security_system_title()}
      description={security === "browser_runtime"
        ? m.update_webview_detail()
        : m.update_security_detail()}
    >
      {#if security === "operating_system" && IS_MAC}<Button
          size="compact"
          onclick={() => void commands.openSoftwareUpdate().catch(() => {})}
          >{m.update_security_open()}</Button
        >{/if}
    </SettingsRow>
  {/if}
  <SettingsRow
    settingId="about.diagnostics"
    title={m.pref_about_diagnostics()}
    description={copyOutcome === "failed"
      ? m.about_diagnostics_failed()
      : copyOutcome === "blocked"
        ? m.about_diagnostics_blocked()
        : m.pref_about_diagnostics_help()}
  >
    <div class="actions">
      <Button
        size="compact"
        variant="ghost"
        pending={reading === "review"}
        disabled={reading === "copy"}
        aria-expanded={reviewing}
        aria-controls="about-diagnostics-report"
        onclick={() => void toggleReview()}
        >{reviewing ? m.about_diagnostics_hide() : m.about_diagnostics_review()}</Button
      >
      <Button
        size="compact"
        pending={reading === "copy"}
        disabled={reading === "review"}
        onclick={() => void copyDiagnostics()}>{m.about_diagnostics_copy()}</Button
      >
    </div>
  </SettingsRow>
  {#if reviewing && report !== null}
    <div class="report" id="about-diagnostics-report">
      <textarea readonly rows="12" spellcheck="false" aria-label={m.pref_about_diagnostics()}
        >{report}</textarea
      >
    </div>
  {/if}
  <SettingsRow title={m.about_logs()} description={m.about_logs_help()}>
    <Button size="compact" onclick={() => void commands.diagnosticsShowLogs().catch(() => false)}
      >{m.about_logs_show()}</Button
    >
  </SettingsRow>
</SettingsGroup>
<SettingsGroup title={m.settings_advanced()}>
  <SettingsRow
    settingId="about.reset"
    title={m.pref_about_reset()}
    description={outcome === "done"
      ? m.about_reset_done()
      : outcome === "failed"
        ? m.about_reset_failed()
        : m.pref_about_reset_help()}
  >
    <div class="actions">
      {#if confirming}
        <Button
          size="compact"
          variant="ghost"
          disabled={resetting}
          onclick={() => (confirming = false)}>{m.action_cancel()}</Button
        >
        <Button size="compact" variant="danger" pending={resetting} onclick={() => void reset()}
          >{m.about_reset_confirm()}</Button
        >
      {:else}
        <Button
          size="compact"
          onclick={() => {
            outcome = null;
            confirming = true;
          }}>{m.about_reset_action()}</Button
        >
      {/if}
    </div>
  </SettingsRow>
</SettingsGroup>

<style>
  dialog {
    box-sizing: border-box;
    inline-size: min(420px, calc(100vw - 40px));
    max-block-size: calc(100vh - 40px);
    overflow: auto;
    margin: auto;
    padding: 24px;
    color: var(--color-text);
    background: var(--color-raised);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-card);
    box-shadow: var(--shadow-overlay);
  }

  dialog h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  dialog p {
    margin-block: 12px 20px;
    color: var(--color-muted);
    font-size: var(--text-label);
    line-height: 1.5;
  }

  .hero {
    gap: 20px;
    padding-block: 18px 40px;
  }

  .identity {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }

  .brand-icon {
    inline-size: 72px;
    block-size: 72px;
    object-fit: contain;
  }

  .octane-wordmark {
    color: var(--color-text);
    font-size: 20px;
    font-weight: 650;
    letter-spacing: 0.06em;
    line-height: 1.2;
    white-space: nowrap;
  }

  .meta,
  .platform {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: 0;
    color: var(--color-muted);
    font-size: var(--text-label);
    line-height: 1.4;
  }

  .version {
    color: var(--color-label-secondary);
    font-weight: 500;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }

  .report {
    padding: 0 18px 14px;
  }

  .report + :global(.ui-settings-row)::before {
    content: "";
    position: absolute;
    inset-inline: 16px 0;
    top: 0;
    height: 1px;
    background: var(--color-border);
  }

  .report textarea {
    box-sizing: border-box;
    inline-size: 100%;
    margin: 0;
    padding: 12px 14px;
    resize: vertical;
    border: 0;
    border-radius: var(--radius-field);
    background: var(--color-field);
    color: var(--color-text);
    font-family: var(--font-mono);
    font-size: var(--text-label);
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .report textarea:focus-visible {
    outline: 2px solid var(--color-ring);
    outline-offset: 2px;
  }
</style>
