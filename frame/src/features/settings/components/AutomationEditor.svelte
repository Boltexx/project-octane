<script lang="ts">
  import { onDestroy } from "svelte";
  import * as m from "$shared/i18n/messages";
  import { commands } from "$shared/ipc/bindings";
  import Button from "$shared/ui/Button";
  import Field from "$shared/ui/Field";
  import Icon from "$shared/ui/Icon";
  import TextArea from "$shared/ui/TextArea";
  import { FolderOpenIcon, PlayCircleIcon } from "@hugeicons/core-free-icons";
  import { examples, withinLimits } from "../lib/automation";

  let { profile }: { profile: string } = $props();
  type Preview = Extract<
    Awaited<ReturnType<typeof commands.automationPreview>>,
    { status: "ok" }
  >["data"];
  type Replacement = keyof typeof examples | "file";
  type Operation = "preview" | "apply" | "load" | "save";

  let source = $state(examples.sites);
  let original = $state(examples.sites);
  let input = $state("");
  let busy = $state<Operation | null>(null);
  let replacement = $state<Replacement | null>(null);
  let preview = $state.raw<Preview | null>(null);
  let error = $state("");
  let notice = $state("");
  const valid = $derived(withinLimits(source, input));
  const locked = $derived(!!busy && busy !== "preview");
  let expires: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;

  function invalidate() {
    revision++;
    clearTimeout(expires);
    preview = null;
    replacement = null;
    error = "";
    notice = "";
  }
  onDestroy(invalidate);

  // The host owns the reviewed actions. Never send editable URLs on Apply.
  // Reject even a successful reply if the draft changed while it was in flight.
  async function perform<T>(
    kind: Operation,
    request: () => Promise<{ status: "ok"; data: T } | { status: "error"; error: string }>,
    accept: (data: T) => void,
  ) {
    if (busy) return;
    invalidate();
    const started = revision;
    busy = kind;
    try {
      const reply = await request();
      if (started !== revision) return;
      if (reply.status === "error") error = reply.error;
      else accept(reply.data);
    } catch {
      if (started === revision) error = m.automation_failed();
    } finally {
      busy = null;
    }
  }

  function replace(next: Replacement, confirmed = false) {
    if (busy) return;
    invalidate();
    if (source !== original && !confirmed) {
      replacement = next;
      return;
    }
    const install = (text: string | null) => {
      if (text === null) return;
      original = text;
      source = text;
      input = "";
    };
    if (next === "file") void perform("load", () => commands.automationLoad(profile), install);
    else install(examples[next]);
  }

  function save() {
    void perform(
      "save",
      () => commands.automationSave(profile, source),
      (saved) => {
        if (!saved) return;
        original = source;
        notice = m.export_saved();
      },
    );
  }

  function inspect() {
    void perform(
      "preview",
      () => commands.automationPreview(profile, source, input),
      (result) => {
        preview = result;
        if (result.ticket) {
          expires = setTimeout(() => {
            preview = null;
            notice = m.automation_expired();
          }, 120_000);
        }
      },
    );
  }

  function apply() {
    const ticket = preview?.ticket;
    if (!ticket || !preview?.urls.length) return;
    void perform(
      "apply",
      () => commands.automationApply(profile, ticket),
      (count) => {
        notice = m.automation_opened({ count: String(count) });
      },
    );
  }

  const api = [
    ["octane.open(url)", m.automation_open_help],
    ["octane.input()", m.automation_input_help],
    ["octane.encode(text)", m.automation_encode_help],
    ["octane.tab_count()", m.automation_count_help],
    ["octane.log(text)", m.automation_log_help],
  ] as const;
</script>

<div class="editor">
  <div class="bar">
    <div class="actions">
      <span>{m.automation_examples()}</span>
      <Button disabled={!!busy} onclick={() => replace("sites")}>{m.automation_sites()}</Button>
      <Button disabled={!!busy} onclick={() => replace("search")}>{m.automation_search()}</Button>
    </div>
    <div class="actions">
      <Button
        variant="ghost"
        disabled={!!busy}
        pending={busy === "load"}
        onclick={() => replace("file")}
      >
        <Icon icon={FolderOpenIcon} size={15} />{m.automation_load()}
      </Button>
      <Button
        variant="ghost"
        disabled={!!busy || !source.trim() || !withinLimits(source, "")}
        pending={busy === "save"}
        onclick={save}
      >
        {m.automation_save()}
      </Button>
    </div>
  </div>
  {#if replacement}
    {@const next = replacement}
    <div class="bar confirm">
      <span role="alert">{m.automation_replace()}</span>
      <div class="actions">
        <Button onclick={() => (replacement = null)}>{m.action_cancel()}</Button>
        <Button variant="danger" onclick={() => replace(next, true)}
          >{m.automation_replace_action()}</Button
        >
      </div>
    </div>
  {/if}
  <div class="code">
    <TextArea
      label={m.automation_script()}
      rows={9}
      spellcheck={false}
      autocapitalize="off"
      autocomplete="off"
      bind:value={source}
      oninput={invalidate}
      disabled={locked}
    />
  </div>
  <div class="parameters">
    <Field
      label={m.automation_input()}
      bind:value={input}
      oninput={invalidate}
      disabled={locked}
      autocomplete="off"
      spellcheck={false}
    />
    <Button
      variant={preview ? "secondary" : "primary"}
      pending={busy === "preview"}
      disabled={!!busy || !source.trim() || !valid || !!replacement}
      onclick={inspect}
    >
      <Icon icon={PlayCircleIcon} size={15} />{m.settings_preview()}
    </Button>
  </div>
  {#if !valid || error}
    <p class="error" role="alert">{!valid ? m.automation_limits() : error}</p>
  {/if}
  <div role="status" aria-live="polite">
    {#if notice}<p>{notice}</p>{/if}
    {#if preview}
      <div class="review">
        {#if preview.logs.length}
          <strong>{m.automation_log()}</strong>
          <pre>{preview.logs.join("\n")}</pre>
        {/if}
        {#if preview.ticket && preview.urls.length}
          <p>{m.automation_review()}</p>
          <ol>
            {#each preview.urls as url, index (index)}
              <li><bdi dir="ltr">{url}</bdi></li>
            {/each}
          </ol>
          <Button variant="primary" disabled={!!busy} onclick={apply}
            >{m.open_tabs()} ({preview.urls.length})</Button
          >
        {:else}
          <p>{m.automation_none()}</p>
        {/if}
      </div>
    {/if}
  </div>
  <details>
    <summary>Octane API</summary>
    <dl>
      {#each api as [call, help] (call)}
        <dt><code>{call}</code></dt>
        <dd>{help()}</dd>
      {/each}
    </dl>
  </details>
</div>

<style>
  .editor {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    padding: 16px;
    color: var(--color-text);
    background: var(--color-surface);
    border-radius: var(--radius-card);
    box-shadow: var(--shadow-card);
    font-size: var(--text-body);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .bar,
  .actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .bar {
    justify-content: space-between;
  }

  .actions > span,
  dd,
  p {
    color: var(--color-muted);
    font-size: var(--text-label);
  }

  .parameters {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: end;
    gap: 8px;
  }

  .code,
  code,
  pre,
  li {
    font-family: var(--font-mono);
    tab-size: 2;
  }

  .confirm,
  pre {
    padding: 12px;
    background: var(--color-field);
    border-radius: var(--radius-control);
  }

  .error {
    color: var(--color-danger);
  }

  .error,
  pre {
    white-space: pre-wrap;
  }

  pre,
  li,
  .error {
    user-select: text;
  }

  .review,
  dl {
    display: grid;
    gap: 8px 16px;
  }

  .review {
    justify-items: start;
    grid-template-columns: minmax(0, 1fr);
  }

  pre {
    max-block-size: 160px;
    overflow: auto;
    inline-size: 100%;
  }

  ol {
    list-style: decimal;
    padding-inline-start: 24px;
    font-size: var(--text-label);
  }

  li + li {
    margin-block-start: 4px;
  }

  [role="status"]:empty {
    display: none;
  }

  details {
    border-block-start: 1px solid var(--color-border);
    padding-block-start: 12px;
  }

  summary {
    cursor: pointer;
    font-weight: 500;
  }

  dl {
    grid-template-columns: auto 1fr;
    margin-block-start: 12px;
    font-size: var(--text-label);
  }

  @media (forced-colors: active) {
    .editor {
      border: 1px solid ButtonText;
    }
  }
</style>
