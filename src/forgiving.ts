import { parse as parseStrict, unescapeCSS, unpackPseudos } from "./parse.js";
import { type Selector, SelectorType } from "./types.js";

/** Options for parsing CSS selectors. */
export interface ParseOptions {
    /** Drop selectors that fail to parse from `:is()` and `:where()`. */
    forgiving?: boolean;
}

/** An open `:is()` or `:where()`, or the whole input. */
interface List {
    /** The current selector up to `start`, with a reference for each nested list. */
    text: string;
    /** Index of the first character that is not in `text` yet. */
    start: number;
    /** The nested lists in the current selector. */
    nested: Selector[][][];
    /** The selectors that parsed so far. */
    selectors: Selector[][];
}

/** An open bracket. */
interface Block {
    closer: string;
    /** Whether the block contains selectors, as in `:not()`. */
    hasSelectors: boolean;
    /** If the block is a forgiving list, the list around it. */
    outer?: List;
}

/** The type selector that stands for a nested list. No name can start like this. */
const REFERENCE = "\0_";

function isForgiving(name: string): boolean {
    return name === "is" || name === "where";
}

// The space that can follow an escaped code point.
const reSpace = String.raw`(?:\r\n|[ \t\n\f\r])?`;
const reEscape = String.raw`\\(?:[\da-f]{1,6}${reSpace}|[^\n\f\r])`;
const reRestOfName = String.raw`(?:${reEscape}|[\w\u0080-\uFFFF-]+)*`;
// The name `url`, in which each letter can be an escape, eg. `u\72l`.
const reUrl = String.raw`(?:\\?u|\\0{0,4}[57]5${reSpace})(?:\\?r|\\0{0,4}[57]2${reSpace})(?:\\?l|\\0{0,4}[46]c${reSpace})`;

/** The CSS tokens that decide where a selector in a list ends. */
const reToken = new RegExp(
    [
        // Comment
        String.raw`\/\*(?:[^]*?\*\/|[^]*)`,
        // String, which also ends at a line break
        String.raw`(["'])(?:(?!\1)[^\\\n\f\r]|${reEscape}|\\(?:\r\n|[\n\f\r]))*(?:\1|[\n\f\r]|\\?$)`,
        // Unquoted URL
        String.raw`(?::+|<!--|(?<![\w\u0080-\uFFFF#@-]))${reUrl}\((?![ \t\n\f\r]*["'])(?:[^\\)]|\\[^])*(?:\)|\\?$)`,
        // Escape, with the rest of its name, as no URL starts in there
        `${reEscape}${reRestOfName}`,
        // Name of a pseudo, with the parenthesis after it
        String.raw`(:+${reRestOfName})\(?`,
        String.raw`[()[\]{},]`,
    ].join("|"),
    "gi",
);

/**
 * Puts the nested lists in the place of their references. Throws if one is left
 * over: the strict parser can take a reference for text, eg. it reads all of
 * `:foo("("):is(a):foo(")")` as one argument.
 * @param parsed Selectors that can have references in them.
 * @param nested The lists that the references stand for.
 */
function insertLists(parsed: Selector[][], nested: Selector[][][]): void {
    const pending = parsed.flat();
    let remaining = nested.length;

    while (remaining > 0) {
        const token = pending.pop();

        if (!token) throw new Error("Nested list not found");
        if (token.type !== SelectorType.Pseudo || !Array.isArray(token.data)) {
            continue;
        }

        const [[first]] = token.data;

        if (
            isForgiving(token.name) &&
            first.type === SelectorType.Tag &&
            first.name === REFERENCE
        ) {
            // `pending` gives the last list first.
            remaining -= 1;
            token.data = nested[remaining];
        } else {
            for (const inner of token.data.flat()) pending.push(inner);
        }
    }
}

/**
 * Parses the current selector of `list` and adds it if it is valid.
 * @param list List to add to.
 * @param rest The part of the selector that is not in `list.text` yet.
 * @returns Whether the selector is valid.
 */
function didAddSelector(list: List, rest: string): boolean {
    try {
        const parsed = parseStrict(list.text + rest);
        insertLists(parsed, list.nested);
        for (const tokens of parsed) list.selectors.push(tokens);
        return true;
    } catch {
        return false;
    }
}

/**
 * Finds the selectors in each `:is()` and `:where()` by the rules of CSS syntax
 * and gives them to the strict parser one by one. A nested list is parsed first
 * and replaced with a short reference, so that no text is parsed twice.
 * @param selector Selector to parse.
 */
function parseForgiving(selector: string): Selector[][] {
    // As in CSS. An escape doesn't give this character either.
    selector = selector.replaceAll("\0", "\u{FFFD}");

    const blocks: Block[] = [];
    let list: List = { text: "", start: 0, nested: [], selectors: [] };

    for (const match of selector.matchAll(reToken)) {
        const { 0: token, 2: pseudo, index } = match;
        const end = index + token.length;
        const block = blocks.at(-1);

        // After a pseudo's name, the parenthesis is the only other character.
        if (pseudo ? token !== pseudo : "([{".includes(token)) {
            // Without its first colon, so that a pseudo-element keeps one.
            const name = pseudo
                ? unescapeCSS(pseudo).slice(1).toLowerCase()
                : "";
            const hasSelectors =
                block?.hasSelectors !== false && unpackPseudos.has(name);
            const opened: Block = {
                closer: token === "[" ? "]" : token === "{" ? "}" : ")",
                hasSelectors,
            };
            blocks.push(opened);

            if (hasSelectors && isForgiving(name)) {
                list.text += `${selector.slice(list.start, end)}${REFERENCE}`;
                opened.outer = list;
                list = { text: "", start: end, nested: [], selectors: [] };
            }
        } else if (token === block?.closer) {
            blocks.pop();

            if (block.outer) {
                didAddSelector(list, selector.slice(list.start, index));
                block.outer.nested.push(list.selectors);
                block.outer.start = index;
                list = block.outer;
            }
        } else if (token === "," && block?.outer) {
            didAddSelector(list, selector.slice(list.start, index));
            list = { ...list, text: "", start: end, nested: [] };
        }
    }

    if (
        blocks.length === 0 &&
        didAddSelector(list, selector.slice(list.start))
    ) {
        return list.selectors;
    }

    // Use the strict parser when a block stays open or the outer selector fails.
    return parseStrict(selector);
}

/**
 * Parses `selector`.
 * @param selector Selector to parse.
 */
// biome-ignore lint/style/useUnifiedTypeSignatures: This overload keeps `selectors.map(parse)` valid.
export function parse(selector: string): Selector[][];
/**
 * Parses `selector`.
 * @param selector Selector to parse.
 * @param options Parsing options.
 * @returns Returns a two-dimensional array.
 * The first dimension represents selectors separated by commas (eg. `sub1, sub2`),
 * the second contains the relevant tokens for that selector.
 */
export function parse(selector: string, options?: ParseOptions): Selector[][];
export function parse(selector: string, options?: ParseOptions): Selector[][] {
    if (options?.forgiving) return parseForgiving(selector);
    return parseStrict(selector);
}
