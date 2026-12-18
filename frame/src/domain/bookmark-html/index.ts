import { commands, type HtmlBookmarkImportOutcomeView } from "$shared/ipc/bindings";

export type BookmarkHtmlImportOutcome = HtmlBookmarkImportOutcomeView;

/** Opens the native picker and imports one Netscape bookmark HTML file. */
export async function importBookmarksHtml(): Promise<BookmarkHtmlImportOutcome> {
  try {
    return await commands.importBookmarksHtml();
  } catch {
    return { kind: "failed" };
  }
}
