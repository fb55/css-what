import { parse as parseStrict, unescapeCSS, unpackPseudos } from "./parse.js";
import { type Selector, SelectorType } from "./types.js";

/** The whole input, or the argument of an `:is()` or `:where()`. */
interface List {
    /** The nested lists in the current selector. */
    nested: Selector[][][];
    /** The selectors that parsed so far. */
    selectors: Selector[][];
    /** Index of the first character that is not in `text` yet. */
    start: number;
    /** The current selector up to `start`, with a reference for each nested list. */
    text: string;
}

/** An open bracket, or the whole input. */
interface Block {
    closer: string;
    /** Whether the block contains selectors, as in `:not()`. */
    hasSelectors: boolean;
    /** Whether the block is an `:is()` or `:where()`, which has its own `list`. */
    isForgiving: boolean;
    /** The innermost list around the content of the block. */
    list: List;
    /** The block around this one. The whole input has none. */
    outer?: Block;
}

/** The type selector that stands for a nested list. No name can start like this. */
const REFERENCE = "\0_";

// The space that can follow an escaped code point.
const reSpace = String.raw`(?:\r\n|[ \t\n\f\r])?`;
const reEscape = String.raw`\\(?:[\da-f]{1,6}${reSpace}|[^\n\f\r])`;
const reRestOfName = String.raw`(?:${reEscape}|[\w\u0080-\uFFFF-]+)*`;
// The name `url`, in which each letter can be an escape, eg. `u\72l`.
const reUrl = String.raw`(?:\\?u|\\0{0,4}[57]5${reSpace})(?:\\?r|\\0{0,4}[57]2${reSpace})(?:\\?l|\\0{0,4}[46]c${reSpace})`;

/** The CSS tokens that decide where a selector in a list ends. */
// oxlint-disable-next-line require-unicode-regexp -- `[\u0080-\uFFFF]` with `u` stops matching non-BMP characters, and the strict parser also reads one UTF-16 code unit at a time.
const reToken = new RegExp(
    [
        // Comment
        String.raw`\/\*(?:[^]*?\*\/|[^]*)`,
        // Unquoted URL
        String.raw`(?::+|<!--|(?<![\w\u0080-\uFFFF#@-]))${reUrl}\((?![ \t\n\f\r]*["'])(?:[^\\)]|\\[^])*(?:\)|\\?$)`,
        // Escape, with the rest of its name, as no URL starts in there
        `${reEscape}${reRestOfName}`,
        // Name of a pseudo, with the parenthesis after it
        String.raw`(:+${reRestOfName})\(?`,
        // String, which also ends at a line break
        String.raw`(["'])(?:(?!\2)[^\\\n\f\r]|${reEscape}|\\(?:\r\n|[\n\f\r]))*(?:\2|[\n\f\r]|\\?$)`,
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

    // oxlint-disable-next-line no-magic-numbers -- Runs until no list is left.
    while (nested.length > 0) {
        const token = pending.pop();

        if (!token) throw new Error("Nested list not found");

        if (token.type === SelectorType.Pseudo && Array.isArray(token.data)) {
            const [[first]] = token.data;

            if (first.type === SelectorType.Tag && first.name === REFERENCE) {
                // `pending` gives the last list first.
                token.data = nested.pop() ?? null;
            } else {
                for (const inner of token.data.flat()) pending.push(inner);
            }
        }
    }
}

function createList(start: number): List {
    return { nested: [], selectors: [], start, text: "" };
}

/**
 * Ends the current selector of `list`, and adds it if it is valid.
 * @param list List to add to.
 * @param selector The whole input.
 * @param end Index of the comma or parenthesis after the selector.
 */
function endSelector(list: List, selector: string, end: number): void {
    const { nested, start, text } = list;
    list.nested = [];
    // oxlint-disable-next-line no-magic-numbers -- Skips the comma or parenthesis.
    list.start = end + 1;
    list.text = "";

    try {
        const parsed = parseStrict(text + selector.slice(start, end));
        insertLists(parsed, nested);
        for (const tokens of parsed) list.selectors.push(tokens);
    } catch {
        // An invalid selector is dropped.
    }
}

function openBlock(outer: Block, match: RegExpExecArray): Block {
    const [token, pseudo = ""] = match;
    const end = match.index + token.length;
    // Without its first colon, so that a pseudo-element keeps one.
    const name = unescapeCSS(pseudo).replace(":", "").toLowerCase();
    const hasSelectors = outer.hasSelectors && unpackPseudos.has(name);
    const isForgiving = hasSelectors && (name === "is" || name === "where");

    if (isForgiving) {
        outer.list.text += match.input.slice(outer.list.start, end) + REFERENCE;
    }

    let closer = ")";
    if (token === "[") closer = "]";
    else if (token === "{") closer = "}";

    return {
        closer,
        hasSelectors,
        isForgiving,
        list: isForgiving ? createList(end) : outer.list,
        outer,
    };
}

function closeBlock(block: Block, outer: Block, match: RegExpExecArray): Block {
    if (block.isForgiving) {
        endSelector(block.list, match.input, match.index);
        outer.list.nested.push(block.list.selectors);
        outer.list.start = match.index;
    }

    return outer;
}

/**
 * Finds the selectors in each `:is()` and `:where()` by the rules of CSS syntax
 * and gives them to the strict parser one by one. A nested list is parsed first
 * and replaced with a short reference, so that no text is parsed twice.
 * @param selector Selector to parse.
 * @returns The selectors, as from the strict parser.
 */
function parseForgiving(selector: string): Selector[][] {
    // oxlint-disable-next-line no-magic-numbers -- Index of the first character.
    const list = createList(0);
    let block: Block = {
        closer: "",
        hasSelectors: true,
        isForgiving: false,
        list,
    };

    for (const match of selector.matchAll(reToken)) {
        const [token, pseudo] = match;

        // After a pseudo's name, the parenthesis is the only other character.
        if (pseudo ? token !== pseudo : "([{".includes(token)) {
            block = openBlock(block, match);
        } else if (token === block.closer && block.outer) {
            block = closeBlock(block, block.outer, match);
        } else if (token === "," && block.isForgiving) {
            endSelector(block.list, selector, match.index);
        }
    }

    if (!block.outer) endSelector(list, selector, selector.length);

    // Use the strict parser when a block stays open or the outer selector fails.
    // oxlint-disable-next-line no-magic-numbers -- Checks for an empty list.
    return list.selectors.length > 0 ? list.selectors : parseStrict(selector);
}

/** Options for parsing CSS selectors. */
export interface ParseOptions {
    /** Drop selectors that fail to parse from `:is()` and `:where()`. */
    forgiving?: boolean;
}

/**
 * Parses `selector`.
 * @param selector Selector to parse.
 * @returns The selectors, each as an array of its tokens.
 */
export function parse(selector: string): Selector[][];
/**
 * Parses `selector`.
 * @param selector Selector to parse.
 * @param options Parsing options.
 * @returns Returns a two-dimensional array.
 * The first dimension represents selectors separated by commas (eg. `sub1, sub2`),
 * the second contains the relevant tokens for that selector.
 */
// oxlint-disable-next-line typescript/unified-signatures -- The overload without options keeps `selectors.map(parse)` valid.
export function parse(selector: string, options?: ParseOptions): Selector[][];
export function parse(selector: string, options?: ParseOptions): Selector[][] {
    if (options?.forgiving ?? false) {
        // As in CSS. An escape doesn't give this character either.
        return parseForgiving(selector.replaceAll("\0", "\u{FFFD}"));
    }

    return parseStrict(selector);
}
