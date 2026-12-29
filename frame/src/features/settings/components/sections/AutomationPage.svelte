<script lang="ts">
  import { tabs } from "$domain/tabs";
  import * as m from "$shared/i18n/messages";
  import AutomationEditor from "../AutomationEditor.svelte";

  const profile = $derived(tabs.profile());
</script>

{#if profile?.id && (profile.kind === "default" || profile.kind === "named")}
  {#key profile.id}<AutomationEditor profile={profile.id} />{/key}
{:else}
  <p role="status">{m.automation_private()}</p>
{/if}
