//! Reads the Netscape bookmark HTML format used by Chrome, Firefox and
//! browsers that can export bookmarks for other browsers.

use dom_query::{Document, NodeRef};
use zephium_core::bookmarks::{clean_title, ImportNode, MAX_DEPTH, MAX_URL_BYTES};

/// Limits parsing work and the tree passed to the bookmark store.
pub const MAX_BOOKMARK_HTML_BYTES: usize = 8 * 1024 * 1024;
const MAX_HTML_NODES: usize = 50_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BookmarkHtmlError {
    TooLarge,
    Invalid,
}

/// Parses one browser bookmark file, retaining folder nesting and sibling order.
/// Unsafe/non-web addresses and malformed entries are skipped.
pub fn parse_bookmarks_html(html: &str) -> Result<Vec<ImportNode>, BookmarkHtmlError> {
    if html.len() > MAX_BOOKMARK_HTML_BYTES {
        return Err(BookmarkHtmlError::TooLarge);
    }

    let document = Document::from(html);
    let list = find_element(document.root(), "dl").ok_or(BookmarkHtmlError::Invalid)?;
    let mut remaining = MAX_HTML_NODES;
    let nodes = read_list(list, 1, &mut remaining)?;
    if nodes.is_empty() {
        return Err(BookmarkHtmlError::Invalid);
    }
    Ok(nodes)
}

fn name(node: NodeRef<'_>) -> String {
    node.node_name()
        .map(|name| name.to_ascii_lowercase())
        .unwrap_or_default()
}

fn find_element<'a>(node: NodeRef<'a>, wanted: &str) -> Option<NodeRef<'a>> {
    for child in node.element_children() {
        if name(child) == wanted {
            return Some(child);
        }
        if let Some(found) = find_element(child, wanted) {
            return Some(found);
        }
    }
    None
}

fn nested_list(entry: NodeRef<'_>) -> Option<NodeRef<'_>> {
    if let Some(list) = find_element(entry, "dl") {
        return Some(list);
    }

    // Netscape bookmark files commonly put a folder's DL immediately after
    // its DT, while some parsers retain it inside the DT.
    let mut sibling = entry.next_element_sibling();
    while let Some(node) = sibling {
        match name(node).as_str() {
            "dt" => break,
            "dl" => return Some(node),
            _ => {
                if let Some(list) = find_element(node, "dl") {
                    return Some(list);
                }
            }
        }
        sibling = node.next_element_sibling();
    }
    None
}

fn read_list(
    list: NodeRef<'_>,
    depth: usize,
    remaining: &mut usize,
) -> Result<Vec<ImportNode>, BookmarkHtmlError> {
    let mut result = Vec::new();
    read_entries(list, depth, remaining, &mut result)?;
    Ok(result)
}

/// Walk wrappers such as the `<p>` emitted by Netscape format, but never walk
/// into a descendant DL here; it belongs to its folder entry.
fn read_entries(
    container: NodeRef<'_>,
    depth: usize,
    remaining: &mut usize,
    result: &mut Vec<ImportNode>,
) -> Result<(), BookmarkHtmlError> {
    for child in container.element_children() {
        match name(child).as_str() {
            "dl" => continue,
            "dt" => {
                if *remaining == 0 {
                    return Err(BookmarkHtmlError::TooLarge);
                }
                *remaining -= 1;
                if let Some(folder_title) = find_element(child, "h3") {
                    if depth >= MAX_DEPTH {
                        return Err(BookmarkHtmlError::TooLarge);
                    }
                    let title = clean_title(&folder_title.text());
                    let children = nested_list(child)
                        .map(|list| read_list(list, depth + 1, remaining))
                        .transpose()?
                        .unwrap_or_default();
                    result.push(ImportNode::Folder { title, children });
                } else if let Some(anchor) = find_element(child, "a") {
                    if let Some(url) = anchor.attr("href") {
                        let url = url.trim();
                        if url.len() <= MAX_URL_BYTES {
                            if let Some(url) = zephium_core::navigation::web_address(url) {
                                let title = clean_title(&anchor.text());
                                result.push(ImportNode::Link {
                                    title,
                                    url: url.to_string(),
                                });
                            }
                        }
                    }
                }
            }
            _ => read_entries(child, depth, remaining, result)?,
        }
    }
    Ok(())
}
