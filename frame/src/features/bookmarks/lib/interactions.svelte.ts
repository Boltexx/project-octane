import { untrack } from "svelte";
import { uiCommands } from "$domain/ui-commands";
import * as notices from "$session/notice.svelte";
import * as m from "$shared/i18n/messages";
import { commands, type BookmarkView } from "$shared/ipc/bindings";

type Action = "rename" | "move" | "remove";
type Request = { profile: string; id: string; action: Action };

// Only an ID crosses the lazy manager boundary. Look up the current row in
// the same profile before showing a form or a deletion confirmation.
let requested = $state.raw<Request | null>(null);
let expiry: ReturnType<typeof setTimeout> | undefined;

export function manage(profile: string, id: string, action: Action) {
  clearTimeout(expiry);
  requested = { profile, id, action };
  expiry = setTimeout(() => (requested = null), 10_000);
}

export function takeRequest(profile: string) {
  const request = requested;
  if (!request || request.profile !== profile) return null;
  clearTimeout(expiry);
  requested = null;
  return request;
}

export async function openLink(url: string, newTab: boolean) {
  const result = await commands.browserOpenUrl(url, newTab).catch(() => null);
  if (!result?.accepted) notices.show(m.panel_action_failed());
}

// Native dispatches bookmark.menu.* to the window. Only the control that
// actually opened that menu may consume the selection.
let active: { owner: symbol; profile: string; row: BookmarkView } | null = null;

export function bookmarkMenu(
  profile: () => string | null,
  items: () => BookmarkView[],
  openFolder: (id: string) => void,
  edit: (item: BookmarkView, action: Action) => void,
) {
  const owner = Symbol();
  let seen = untrack(() => uiCommands.uiCommand().seq);

  $effect(() => {
    const current = profile();
    return () => {
      if (active?.owner === owner) active = null;
      if (current && requested?.profile === current) takeRequest(current);
    };
  });

  $effect(() => {
    const command = uiCommands.uiCommand();
    if (command.seq === seen) return;
    seen = command.seq;
    if (!command.id.startsWith("bookmark.menu.") || active?.owner !== owner) return;
    const target = active;
    active = null;
    untrack(() => {
      if (profile() !== target.profile || !items().includes(target.row)) return;
      const { row } = target;
      const action = command.id.slice("bookmark.menu.".length);
      if (action === "open" && row.url === null) openFolder(row.id);
      else if ((action === "open" || action === "openNewTab") && row.url)
        void openLink(row.url, action === "openNewTab");
      else if (action === "copyLink" && row.url)
        void navigator.clipboard.writeText(row.url).then(
          () => notices.show(m.notice_link_copied()),
          () => notices.show(m.panel_action_failed()),
        );
      else if (action === "rename" || action === "move") edit(row, action);
      else if (action === (row.url === null ? "removeFolder" : "remove")) edit(row, "remove");
    });
  });

  return (event: MouseEvent | KeyboardEvent, row: BookmarkView) => {
    event.preventDefault();
    const current = profile();
    if (current === null) return;
    const target = { owner, profile: current, row };
    active = target;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const point = event.type === "contextmenu" && event instanceof MouseEvent ? event : null;
    void commands
      .bookmarkMenuPopup(
        point?.clientX || rect.left,
        point?.clientY || rect.bottom,
        row.url === null,
      )
      .catch(() => false)
      .then((opened) => {
        if (!opened && active === target) {
          active = null;
          notices.show(m.panel_action_failed());
        }
      });
  };
}
