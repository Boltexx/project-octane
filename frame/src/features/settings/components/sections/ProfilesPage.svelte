<script lang="ts">
  import { onMount } from "svelte";
  import { Add01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
  import type { ProfileEntryView } from "$shared/ipc/bindings";
  import { drawn, profiles } from "$domain/profiles";
  import { takeNewRequest } from "$session/profile-sheet.svelte";
  import * as m from "$shared/i18n/messages";
  import Button from "$shared/ui/Button";
  import Icon from "$shared/ui/Icon";
  import ProfileAvatar, { AVATAR_COLORS } from "$shared/ui/ProfileAvatar";
  import ProfileSheet from "../profiles/ProfileSheet.svelte";

  onMount(() => {
    void profiles.retain();
    if (takeNewRequest()) create(true);
    return () => profiles.release();
  });

  const list = $derived(profiles.all());
  const currentId = $derived(profiles.current()?.id ?? null);
  let sheetOpen = $state(false);
  let editing = $state.raw<ProfileEntryView | null>(null);
  let switching = $state<string | null>(null);
  let failed = $state<string | null>(null);
  /** A new profile starts on the first colour no other profile wears. */
  const nextColor = $derived(
    Array.from({ length: AVATAR_COLORS }, (_, index) => (index + 1) % AVATAR_COLORS).find(
      (color) => !list.some((profile) => profile.avatar.color === color),
    ) ?? 1,
  );

  let andSwitch = $state(false);
  function create(fromSidebar = false) {
    andSwitch = fromSidebar;
    editing = null;
    sheetOpen = true;
  }

  function edit(profile: ProfileEntryView) {
    editing = profile;
    sheetOpen = true;
  }

  async function switchTo(profile: ProfileEntryView) {
    if (switching) return;
    switching = profile.id;
    failed = null;
    if (!(await profiles.switchTo(profile.id))) failed = profile.id;
    switching = null;
  }
</script>

<section class="profiles" aria-label={m.profiles_list_label()}>
  <ul class="list">
    {#each list as profile (profile.id)}
      {@const here = profile.id === currentId}
      <li class="row" aria-current={here || undefined}>
        <ProfileAvatar view={drawn(profile)} size={40} />
        <div class="copy">
          <strong title={profile.name}>{profile.name}</strong>
          <small
            >{profile.kind === "default"
              ? m.profiles_kind_default()
              : m.profiles_kind_named()}</small
          >
          {#if failed === profile.id}
            <small class="failed" role="alert">{m.profiles_failed()}</small>
          {/if}
        </div>
        <div class="actions">
          {#if here}
            <span class="here">
              <Icon icon={Tick02Icon} size={15} strokeWidth={2.25} />
              {m.profiles_this_window()}
            </span>
          {:else}
            <Button
              size="compact"
              pending={switching === profile.id}
              disabled={!!switching}
              aria-label={m.profiles_switch_label({ name: profile.name })}
              onclick={() => void switchTo(profile)}>{m.profiles_switch()}</Button
            >
          {/if}
          <Button
            size="compact"
            variant="ghost"
            aria-label={m.profiles_edit_label({ name: profile.name })}
            onclick={() => edit(profile)}>{m.profiles_edit()}</Button
          >
        </div>
      </li>
    {/each}
    <li>
      <button type="button" class="add" onclick={() => create()}>
        <span class="add-mark"><Icon icon={Add01Icon} size={16} strokeWidth={1.8} /></span>
        <span>{m.profiles_new()}</span>
      </button>
    </li>
  </ul>
  <p class="note">{m.profiles_list_note()}</p>
</section>

<ProfileSheet
  bind:open={sheetOpen}
  profile={editing}
  current={editing?.id === currentId}
  color={nextColor}
  {andSwitch}
/>

<style>
  .profiles {
    container-type: inline-size;
    margin-block-end: 32px;
  }

  .list {
    overflow: hidden;
    margin: 0;
    padding: 0;
    border-radius: var(--radius-card);
    background: var(--color-surface);
    box-shadow: var(--shadow-card);
    list-style: none;
  }

  .row,
  .add {
    position: relative;
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px 12px;
    box-sizing: border-box;
    min-block-size: 72px;
    padding-block: 12px;
    padding-inline: 16px;
  }

  .row[aria-current="true"] {
    background: color-mix(in srgb, var(--color-accent) 6%, transparent);
  }

  li + li > .add::before,
  li + .row::before {
    position: absolute;
    inset-block-start: 0;
    block-size: 1px;
    background: var(--color-border);
    content: "";
    inset-inline: 16px;
  }

  .copy {
    display: grid;
    gap: 2px;
    min-inline-size: 0;
  }

  strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--color-text);
    font-size: var(--text-page-title);
    font-weight: 500;
    line-height: 19px;
    letter-spacing: -0.008em;
  }

  small {
    overflow-wrap: anywhere;
    color: var(--color-muted);
    font-size: var(--text-label);
    line-height: 1.5;
  }

  .failed {
    color: var(--color-danger);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .here {
    display: inline-flex;
    gap: 5px;
    align-items: center;
    padding-inline: 8px;
    color: var(--color-text);
    font-size: var(--text-label);
    font-weight: 550;
  }

  .here :global(svg) {
    color: var(--color-success);
  }

  .add {
    inline-size: 100%;
    min-block-size: 56px;
    border: 0;
    background: transparent;
    color: var(--color-text);
    font: inherit;
    font-size: var(--text-page-title);
    font-weight: 500;
    text-align: start;
    transition: background-color var(--motion-fast) var(--ease-out);
  }

  .add:hover {
    background: var(--row-hover);
  }

  .add:focus-visible {
    outline-offset: -2px;
  }

  .add-mark {
    display: grid;
    justify-self: center;
    inline-size: 32px;
    block-size: 32px;
    border-radius: var(--radius-capsule);
    background: var(--color-accent-soft);
    color: var(--color-accent);
    place-items: center;
  }

  .note {
    margin-block: 12px 0;
    margin-inline: 16px;
    color: var(--color-muted);
    font-size: var(--text-label);
    line-height: 1.5;
  }

  @container (max-width: 430px) {
    .row {
      grid-template-columns: 40px minmax(0, 1fr);
    }

    .actions {
      grid-column: 2;
    }

    .here {
      padding-inline: 0;
    }
  }

  @media (forced-colors: active) {
    .row[aria-current="true"] {
      outline: 1px solid Highlight;
      outline-offset: -1px;
    }
  }
</style>
