import type { IconSvgElement } from "@hugeicons/svelte";
import {
  Alert02Icon,
  RefreshIcon,
  Shield01Icon,
  SparklesIcon,
  SystemUpdate01Icon,
} from "@hugeicons/core-free-icons";
import * as m from "$shared/i18n/messages";
import { commands } from "$shared/ipc/bindings";
import { IS_MAC, IS_WINDOWS } from "$shared/platform";
import type { SidebarCardAction } from "$shared/ui/SidebarCard";
import { updates } from "$domain/updates";
import * as notices from "./notices.svelte";
import type { UpdateCard, UpdatePill } from "./select";

export type CardView = {
  key: string;
  title: string;
  detail?: string;
  items?: string[];
  icon: IconSvgElement;
  actions: SidebarCardAction[];
  dismiss: () => void;
  /** A passing notice leaves on its own; one that asks for action stays. */
  expires?: number;
};

export function cardView(card: UpdateCard): CardView {
  if (card.kind === "session") {
    return {
      key: "session",
      title: m.session_set_aside_title(),
      detail: m.session_set_aside_detail(),
      icon: Alert02Icon,
      actions: [],
      dismiss: notices.dismissSession,
    };
  }
  if (card.kind === "cleanup") {
    return {
      key: "cleanup",
      title: m.runtime_cleanup_title(),
      detail: m.runtime_cleanup_detail(),
      icon: Shield01Icon,
      actions: [],
      dismiss: notices.dismissCleanup,
    };
  }
  if (card.kind === "updated") {
    return {
      key: `updated:${card.version}`,
      title: m.update_done_title({ version: card.version }),
      items: notices.highlights(card.version),
      icon: SparklesIcon,
      actions: [],
      dismiss: notices.acknowledgeUpdate,
      expires: 12_000,
    };
  }
  if (card.target === "browser_runtime") {
    return {
      key: "security:browser_runtime",
      title: m.update_webview_title(),
      detail: m.update_webview_detail(),
      icon: Shield01Icon,
      actions: [],
      dismiss: notices.dismissSecurity,
    };
  }
  return {
    key: "security:operating_system",
    title: IS_MAC ? m.update_security_mac_title() : m.update_security_system_title(),
    detail: m.update_security_detail(),
    icon: Shield01Icon,
    actions: IS_MAC
      ? [
          {
            label: m.update_security_open(),
            icon: SystemUpdate01Icon,
            onclick: () => void commands.openSoftwareUpdate().catch(() => {}),
          },
        ]
      : [],
    dismiss: notices.dismissSecurity,
  };
}

export const PILL_ICON = RefreshIcon;

export const pillLabel = (pill: UpdatePill) =>
  pill.kind === "manual"
    ? m.pref_about_updates()
    : pill.kind === "ready"
      ? IS_WINDOWS
        ? m.update_review()
        : m.update_relaunch()
      : m.update_installing();

export function activatePill(pill: UpdatePill) {
  if (pill.kind === "manual" || (IS_WINDOWS && pill.kind === "ready"))
    void commands.runCommand("settings.about").catch(() => {});
  else if (pill.kind === "ready") void updates.relaunch();
}
