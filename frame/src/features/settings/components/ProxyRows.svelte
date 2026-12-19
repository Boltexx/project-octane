<script lang="ts">
  import { untrack } from "svelte";
  import * as m from "$shared/i18n/messages";
  import { preferences } from "$domain/preferences";
  import { tabs } from "$domain/tabs";
  import { IS_WINDOWS } from "$shared/platform";
  import WindowsProfileProxy from "./WindowsProfileProxy.svelte";
  import Button from "$shared/ui/Button";
  import Field from "$shared/ui/Field";
  import Select from "$shared/ui/Select";
  import SettingsRow from "$shared/ui/SettingsRow";

  let mode = $derived(preferences.value("network.proxy"));
  const profile = $derived(IS_WINDOWS ? tabs.profile() : null);
  const title = $derived(IS_WINDOWS ? m.pref_network_proxy_default() : m.pref_network_proxy());
  const addressTitle = $derived(
    IS_WINDOWS ? m.pref_network_proxy_default_address() : m.pref_network_proxy_address(),
  );
  let saved = $derived(preferences.value("network.proxy-address"));
  let draft = $state(untrack(() => preferences.value("network.proxy-address")));
  let editing = $state(false);
  let invalid = $state(false);
  $effect(() => {
    const value = preferences.value("network.proxy-address");
    if (!editing) draft = value;
  });
</script>

{#if profile && profile.kind !== "incognito"}
  {#key profile.id}
    <WindowsProfileProxy {profile} />
  {/key}
{/if}

<SettingsRow
  settingId="network.proxy"
  {title}
  description={IS_WINDOWS ? m.pref_network_proxy_help_windows() : m.pref_network_proxy_help_mac()}
>
  <Select
    label={title}
    labelHidden
    value={mode}
    disabled={preferences.saving()}
    options={[
      { value: "system", label: m.network_proxy_system() },
      { value: "http", label: m.network_proxy_http() },
      { value: "socks5", label: m.network_proxy_socks5() },
    ]}
    onchange={(value) => void preferences.set("network.proxy", value)}
  />
</SettingsRow>
{#if mode !== "system"}
  <SettingsRow
    settingId="network.proxy-address"
    title={addressTitle}
    description={m.pref_network_proxy_address_help()}
  >
    <form
      onsubmit={(event) => {
        event.preventDefault();
        void preferences.set("network.proxy-address", draft.trim()).then(() => {
          invalid = preferences.saveFailed();
          if (!invalid) editing = false;
        });
      }}
    >
      <Field
        label={addressTitle}
        labelHidden
        value={draft}
        autocomplete="off"
        spellcheck={false}
        maxlength={300}
        placeholder="proxy.example.com:3128"
        error={invalid ? m.network_proxy_address_invalid() : undefined}
        oninput={(event) => {
          editing = true;
          invalid = false;
          draft = event.currentTarget.value;
        }}
      />
      <Button type="submit" disabled={preferences.saving() || draft.trim() === saved}>
        {m.search_save()}
      </Button>
    </form>
  </SettingsRow>
{/if}

<style>
  form {
    display: flex;
    align-items: start;
    gap: 8px;
    min-inline-size: 0;
  }
</style>
