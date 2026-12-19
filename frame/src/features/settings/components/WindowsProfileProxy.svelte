<script lang="ts">
  import { preferences } from "$domain/preferences";
  import { tabs } from "$domain/tabs";
  import * as m from "$shared/i18n/messages";
  import type { ProfileView } from "$shared/ipc/bindings";
  import Button from "$shared/ui/Button";
  import Field from "$shared/ui/Field";
  import Select from "$shared/ui/Select";
  import SettingsRow from "$shared/ui/SettingsRow";
  import { profileRoutes, updatedProfileRoutes, validProxyAddress } from "../lib/profile-proxy";

  let { profile }: { profile: ProfileView } = $props();
  const routes = $derived(profileRoutes(preferences.value("network.profile-proxies")));
  const saved = $derived(routes?.get(profile.id) ?? "inherit");
  const title = $derived(m.pref_network_profile_proxy_named({ name: profile.name }));
  let mode = $derived(saved.split(" ")[0] ?? "inherit");
  let address = $derived(saved.split(" ")[1] ?? "");
  const manual = $derived(mode === "http" || mode === "socks5");
  const next = $derived(manual ? `${mode} ${address.trim()}` : mode);
  const disabled = $derived(!routes || preferences.saving());
  let invalid = $state(false);

  function save(event: SubmitEvent) {
    event.preventDefault();
    const active = tabs.profile();
    if (
      !routes ||
      disabled ||
      saved === next ||
      active?.id !== profile.id ||
      active.kind === "incognito"
    )
      return;
    if (manual && !validProxyAddress(address.trim())) {
      invalid = true;
      return;
    }
    if (!manual && mode !== "inherit" && mode !== "system") return;
    void preferences.set("network.profile-proxies", updatedProfileRoutes(routes, profile.id, next));
  }
</script>

<SettingsRow
  settingId="network.profile-proxies"
  {title}
  description={m.pref_network_profile_proxy_help()}
>
  {#if routes}
    <form onsubmit={save}>
      <Select
        label={title}
        labelHidden
        value={mode}
        {disabled}
        options={[
          { value: "inherit", label: m.network_proxy_inherit() },
          { value: "system", label: m.network_proxy_system() },
          { value: "http", label: m.network_proxy_http() },
          { value: "socks5", label: m.network_proxy_socks5() },
        ]}
        onchange={(value) => {
          invalid = false;
          mode = value;
        }}
      />
      {#if manual}
        <div class="address">
          <Field
            label={m.pref_network_proxy_address()}
            value={address}
            autocomplete="off"
            spellcheck={false}
            maxlength={260}
            {disabled}
            placeholder="proxy.example.com:3128"
            error={invalid ? m.network_proxy_address_invalid() : undefined}
            oninput={(event) => {
              invalid = false;
              address = event.currentTarget.value;
            }}
          />
        </div>
      {/if}
      <Button type="submit" disabled={disabled || next === saved}>{m.search_save()}</Button>
    </form>
  {:else}
    <span role="alert">{m.settings_save_error()}</span>
  {/if}
</SettingsRow>

<style>
  form {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 8px;
  }

  .address {
    grid-column: 1 / -1;
    grid-row: 2;
    min-inline-size: 0;
  }
</style>
