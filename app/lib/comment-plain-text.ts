import { marked, type Token, type Tokens } from "marked";

// ─── Comment Plain Text ───
// A comment's Markdown read as plain text, for places that show it as a line
// of text rather than rendering it (a Notification's snippet). Nothing is
// turned into HTML: marked only splits the comment into pieces, and their text
// is joined back together without the marks. Raw HTML stays as typed, the same
// way the comment itself shows it.

const BLOCKS = new Set([
  "paragraph",
  "heading",
  "code",
  "blockquote",
  "list",
  "list_item",
  "table",
  "hr",
  "space",
]);

function textOf(tokens: Token[]): string {
  return tokens
    .map((token) => {
      let text = "";
      if (token.type === "list") {
        text = token.items
          .map((item: Tokens.ListItem) => textOf(item.tokens))
          .join(" ");
      } else if (token.type === "table") {
        text = [...token.header, ...token.rows.flat()]
          .map((cell: Tokens.TableCell) => textOf(cell.tokens))
          .join(" ");
      } else if (token.type === "html") {
        text = token.raw;
      } else if ("tokens" in token && token.tokens && token.tokens.length > 0) {
        text = textOf(token.tokens);
      } else if ("text" in token && typeof token.text === "string") {
        text = token.text;
      }
      return BLOCKS.has(token.type) ? ` ${text} ` : text;
    })
    .join("");
}

/** The comment's text on one line, with its Markdown marks removed. */
export function commentPlainText(markdown: string): string {
  return textOf(marked.lexer(markdown)).replace(/\s+/g, " ").trim();
}
