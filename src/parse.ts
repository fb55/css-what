import {
    AttributeAction,
    type AttributeSelector,
    type DataType,
    type Selector,
    SelectorType,
    type Traversal,
    type TraversalType,
} from "./types.js";

// A hex escape consumes one CSS whitespace after it; a CRLF counts as one.
const reName =
    // eslint-disable-next-line unicorn/prefer-unicode-code-point-escapes -- regex has no `u` flag; code-point escapes would require it and alter matching semantics
    /^[^#\\{}@(]?(?:\\(?:[\da-fA-F]{1,6}(?:\r\n|[ \t\n\f\r])?|.|$)|[\w\u00B0-\uFFFF-])+/;
const reEscape = /\\([\da-f]{1,6}(?:\r\n|[ \t\n\f\r])?|(\s)|.|$)/gi;

const enum CharCode {
    LeftParenthesis = 40,
    RightParenthesis = 41,
    LeftSquareBracket = 91,
    RightSquareBracket = 93,
    Comma = 44,
    Period = 46,
    Colon = 58,
    SingleQuote = 39,
    DoubleQuote = 34,
    Plus = 43,
    Tilde = 126,
    Equal = 61,
    Pipe = 124,
    Asterisk = 42,
    GreaterThan = 62,
    LessThan = 60,
    Hash = 35,
    LowerI = 105,
    LowerS = 115,
    BackSlash = 92,

    // Whitespace
    Space = 32,
    Tab = 9,
    NewLine = 10,
    FormFeed = 12,
    CarriageReturn = 13,
}

/** Operator before `=` for each attribute action that compares a value. */
export const attributeActionPrefixes: Map<AttributeAction, string> = new Map([
    [AttributeAction.Equals, ""],
    [AttributeAction.Element, "~"],
    [AttributeAction.Start, "^"],
    [AttributeAction.End, "$"],
    [AttributeAction.Any, "*"],
    [AttributeAction.Not, "!"],
    [AttributeAction.Hyphen, "|"],
]);

const actionTypes = new Map<number, AttributeAction>();
for (const [action, prefix] of attributeActionPrefixes) {
    if (prefix) actionTypes.set(prefix.charCodeAt(0), action);
}

// Pseudos, whose data property is parsed as well.
const unpackPseudos = new Set([
    "has",
    "not",
    "matches",
    "is",
    "where",
    "host",
    "host-context",
]);

/**
 * Pseudo elements defined in CSS Level 1 and CSS Level 2 can be written with
 * a single colon; eg. :before will turn into ::before.
 * @see {@link https://www.w3.org/TR/2018/WD-selectors-4-20181121/#pseudo-element-syntax}
 */
const pseudosToPseudoElements = new Set([
    "before",
    "after",
    "first-line",
    "first-letter",
]);

/**
 * Checks whether a specific selector is a traversal.
 * This is useful eg. in swapping the order of elements that
 * are not traversals.
 * @param selector Selector to check.
 */
export function isTraversal(selector: Selector): selector is Traversal {
    switch (selector.type) {
        case SelectorType.Adjacent:
        case SelectorType.Child:
        case SelectorType.Descendant:
        case SelectorType.Parent:
        case SelectorType.Sibling:
        case SelectorType.ColumnCombinator: {
            return true;
        }
        case SelectorType.Attribute:
        case SelectorType.Pseudo:
        case SelectorType.PseudoElement:
        case SelectorType.Tag:
        case SelectorType.Universal: {
            return false;
        }
    }
}

/** Pseudo-classes whose argument loses matching quotes at both ends. */
export const stripQuotesFromPseudos: Set<string> = new Set([
    "contains",
    "icontains",
]);

function funescape(_: string, escaped: string, escapedWhitespace?: string) {
    // A backslash at EOF (an empty escape) is a parse error → U+FFFD.
    if (escaped === "") {
        return "\u{FFFD}";
    }

    const codePoint = Number.parseInt(escaped, 16);

    // NaN means non-codepoint (e.g., \X where X is not hex)
    if (Number.isNaN(codePoint) || escapedWhitespace) {
        return escaped;
    }

    // Per CSS spec: U+0000, surrogates and out-of-range values → U+FFFD
    if (
        codePoint === 0 ||
        (codePoint >= 0xd8_00 && codePoint <= 0xdf_ff) ||
        codePoint > 0x10_ff_ff
    ) {
        return "\u{FFFD}";
    }

    return String.fromCodePoint(codePoint);
}

function unescapeCSS(cssString: string) {
    if (!cssString.includes("\\")) {
        return cssString;
    }

    // eslint-disable-next-line unicorn/no-unsafe-string-replacement -- replacement is a function, not a string with `$` patterns; this is safe
    return cssString.replace(reEscape, funescape);
}

/**
 * In a string, a backslash before a newline (LF, CRLF, CR or FF) adds nothing.
 * One at the end is kept; other escapes match `reEscape`.
 */
const reStringEscape = new RegExp(
    String.raw`\\(?:\r\n|[\n\f\r])|(?!\\$)(?:${reEscape.source})`,
    reEscape.flags,
);

function unescapeCSSString(cssString: string) {
    return cssString.replace(
        reStringEscape,
        (match, escaped?: string, escapedWhitespace?: string) =>
            escaped === undefined
                ? ""
                : funescape(match, escaped, escapedWhitespace),
    );
}

function isQuote(c: number): boolean {
    return c === CharCode.SingleQuote || c === CharCode.DoubleQuote;
}

function isWhitespace(c: number): boolean {
    return (
        // eslint-disable-next-line unicorn/prefer-includes-over-repeated-comparisons -- hot-path parser predicate; `.includes()` allocates an array per call
        c === CharCode.Space ||
        c === CharCode.Tab ||
        c === CharCode.NewLine ||
        c === CharCode.FormFeed ||
        c === CharCode.CarriageReturn
    );
}

/** Options for parsing CSS selectors. */
export interface ParseOptions {
    /** Discard branches that fail to parse in :is() and :where(). */
    forgiving?: boolean;
}

// Only on a failed branch, find its delimiter outside nested blocks.
function branchEnd(selector: string, start: number, depth: number): number {
    const ends = Array<string>(depth).fill(")");
    let quote = "";
    for (let index = start; index < selector.length; index++) {
        const c = selector[index];
        if (c === "\\") {
            index++;
        } else if (quote) {
            if (c === quote) quote = "";
        } else if (isQuote(selector.charCodeAt(index))) {
            quote = c;
        } else if (selector.startsWith("/*", index)) {
            const end = selector.indexOf("*/", index + 2);
            if (end === -1) break;
            index = end + 1;
        } else if (ends.length === 0 && (c === "," || c === ")")) {
            return index;
        } else if ("([{".includes(c)) {
            ends.push(c === "(" ? ")" : c === "[" ? "]" : "}");
        } else if (c === ends.at(-1)) {
            ends.pop();
        }
    }
    return -1;
}

/**
 * Parse a selector in strict mode.
 * @param selector Selector to parse.
 */
// biome-ignore lint/style/useUnifiedTypeSignatures: The unary overload preserves Array.map(parse).
export function parse(selector: string): Selector[][];
/**
 * Parses `selector`.
 * @param selector Selector to parse.
 * @param options Optional parsing behavior.
 * @returns Returns a two-dimensional array.
 * The first dimension represents selectors separated by commas (eg. `sub1, sub2`),
 * the second contains the relevant tokens for that selector.
 */
export function parse(selector: string, options?: ParseOptions): Selector[][];
export function parse(
    selector: string,
    options: ParseOptions = {},
): Selector[][] {
    const subselects: Selector[][] = [];

    const endIndex = parseSelector(subselects, selector, options.forgiving);

    if (endIndex < selector.length) {
        throw new Error(`Unmatched selector: ${selector.slice(endIndex)}`);
    }

    return subselects;
}

function parseSelector(
    subselects: Selector[][],
    selector: string,
    isForgiving = false,
): number {
    let selectorIndex = 0;
    let tokens: Selector[] = [];

    function getName(offset: number): string {
        const match = selector.slice(selectorIndex + offset).match(reName);

        // Don't let the optional leading character in reName consume a delimiter.
        if (
            !match ||
            (stack.at(-1)?.insideForgiving && ",)[\"'".includes(match[0][0]))
        ) {
            throw new Error(
                `Expected name, found ${selector.slice(selectorIndex)}`,
            );
        }

        const [name] = match;
        selectorIndex += offset + name.length;
        return unescapeCSS(name);
    }

    function stripWhitespace(offset: number) {
        selectorIndex += offset;

        while (
            selectorIndex < selector.length &&
            isWhitespace(selector.charCodeAt(selectorIndex))
        ) {
            selectorIndex++;
        }
    }

    function readValueWithParenthesis(): string {
        selectorIndex += 1;
        const start = selectorIndex;
        const first = selector.charCodeAt(start);
        let quoted = stack.at(-1)?.insideForgiving && isQuote(first);

        for (
            let counter = 1;
            selectorIndex < selector.length;
            selectorIndex++
        ) {
            const c = selector.charCodeAt(selectorIndex);
            if (quoted && selectorIndex !== start && c === first) {
                quoted = false;
                if (
                    counter > 1 &&
                    selector.charCodeAt(selectorIndex + 1) ===
                        CharCode.RightParenthesis
                ) {
                    throw new Error("Parenthesis not matched");
                }
            }
            switch (c) {
                case CharCode.BackSlash: {
                    // Skip next character
                    selectorIndex += 1;
                    // eslint-disable-next-line unicorn/no-break-in-nested-loop
                    break;
                }
                case CharCode.LeftParenthesis: {
                    counter += 1;
                    // eslint-disable-next-line unicorn/no-break-in-nested-loop
                    break;
                }
                case CharCode.RightParenthesis: {
                    counter -= 1;

                    if (counter === 0) {
                        // A leading apostrophe can be plain text after stringify.
                        if (quoted) {
                            const end = selector.indexOf(
                                selector[start],
                                selectorIndex + 1,
                            );
                            if (
                                end !== -1 &&
                                selector[end - 1] !== "\\" &&
                                selector[end + 1] === ")" &&
                                !selector
                                    .slice(selectorIndex + 2, end)
                                    .includes("(")
                            ) {
                                throw new Error("Parenthesis not matched");
                            }
                        }
                        return selector.slice(start, selectorIndex++);
                    }

                    // eslint-disable-next-line unicorn/no-break-in-nested-loop
                    break;
                }
            }
        }

        throw new Error("Parenthesis not matched");
    }

    function addTraversal(type: TraversalType) {
        const last = tokens.at(-1);

        if (last?.type === SelectorType.Descendant) {
            last.type = type;
            return;
        }

        if (last && isTraversal(last)) {
            throw new Error("Did not expect successive traversals.");
        }

        tokens.push({ type });
    }

    function addSpecialAttribute(name: string, action: AttributeAction) {
        tokens.push({
            type: SelectorType.Attribute,
            name,
            action,
            value: getName(1),
            namespace: null,
            ignoreCase: "quirks",
        });
    }

    /**
     * We have finished parsing the current part of the selector.
     *
     * Remove descendant tokens at the end if they exist,
     * and return the last index, so that parsing can be
     * picked up from here.
     */
    function finalizeSubselector() {
        if (tokens.at(-1)?.type === SelectorType.Descendant) {
            tokens.pop();
        }

        if (tokens.length === 0) {
            if (stack.at(-1)?.forgiving) return;
            throw new Error("Empty sub-selector");
        }

        subselects.push(tokens);
    }

    stripWhitespace(0);

    if (selector.length === selectorIndex) {
        return selectorIndex;
    }

    // Enclosing selectors of the nested pseudos (eg. `:is(…)`) being parsed.
    const stack: {
        subselects: Selector[][];
        tokens: Selector[];
        name: string;
        forgiving: boolean;
        // A strict pseudo can still be part of a forgiving branch.
        insideForgiving: boolean;
    }[] = [];

    function didConsumeToken(): boolean {
        const firstChar = selector.charCodeAt(selectorIndex);

        switch (firstChar) {
            // Whitespace
            case CharCode.Space:
            case CharCode.Tab:
            case CharCode.NewLine:
            case CharCode.FormFeed:
            case CharCode.CarriageReturn: {
                tokens.push({ type: SelectorType.Descendant });
                stripWhitespace(1);
                break;
            }
            // Traversals
            case CharCode.GreaterThan: {
                addTraversal(SelectorType.Child);
                stripWhitespace(1);
                break;
            }
            case CharCode.LessThan: {
                addTraversal(SelectorType.Parent);
                stripWhitespace(1);
                break;
            }
            case CharCode.Tilde: {
                addTraversal(SelectorType.Sibling);
                stripWhitespace(1);
                break;
            }
            case CharCode.Plus: {
                addTraversal(SelectorType.Adjacent);
                stripWhitespace(1);
                break;
            }
            // Special attribute selectors: .class, #id
            case CharCode.Period: {
                addSpecialAttribute("class", AttributeAction.Element);
                break;
            }
            case CharCode.Hash: {
                addSpecialAttribute("id", AttributeAction.Equals);
                break;
            }
            case CharCode.LeftSquareBracket: {
                stripWhitespace(1);

                // Determine attribute name and namespace

                let name: string;
                let namespace: string | null = null;

                if (selector.charCodeAt(selectorIndex) === CharCode.Pipe) {
                    // Equivalent to no namespace
                    name = getName(1);
                } else if (selector.startsWith("*|", selectorIndex)) {
                    namespace = "*";
                    name = getName(2);
                } else {
                    name = getName(0);

                    if (
                        selector.charCodeAt(selectorIndex) === CharCode.Pipe &&
                        selector.charCodeAt(selectorIndex + 1) !==
                            CharCode.Equal
                    ) {
                        namespace = name;
                        name = getName(1);
                    }
                }

                // Support unescaped colons in attribute names (e.g., xml:lang)
                while (selector.charCodeAt(selectorIndex) === CharCode.Colon) {
                    name += `:${getName(1)}`;
                }

                stripWhitespace(0);

                // Determine comparison operation

                let action: AttributeAction = AttributeAction.Exists;
                const possibleAction = actionTypes.get(
                    selector.charCodeAt(selectorIndex),
                );

                if (possibleAction) {
                    action = possibleAction;

                    if (
                        selector.charCodeAt(selectorIndex + 1) !==
                        CharCode.Equal
                    ) {
                        throw new Error("Expected `=`");
                    }

                    stripWhitespace(2);
                } else if (
                    selector.charCodeAt(selectorIndex) === CharCode.Equal
                ) {
                    action = AttributeAction.Equals;
                    stripWhitespace(1);
                }

                // Determine value

                let value = "";
                let ignoreCase: boolean | null = null;

                if (action !== "exists") {
                    if (isQuote(selector.charCodeAt(selectorIndex))) {
                        const quote = selector.charCodeAt(selectorIndex);
                        selectorIndex += 1;
                        const sectionStart = selectorIndex;
                        while (
                            selectorIndex < selector.length &&
                            selector.charCodeAt(selectorIndex) !== quote
                        ) {
                            selectorIndex +=
                                // Skip next character if it is escaped
                                selector.charCodeAt(selectorIndex) ===
                                CharCode.BackSlash
                                    ? 2
                                    : 1;
                        }

                        if (selector.charCodeAt(selectorIndex) !== quote) {
                            throw new Error("Attribute value didn't end");
                        }

                        value = unescapeCSSString(
                            selector.slice(sectionStart, selectorIndex),
                        );
                        selectorIndex += 1;
                    } else {
                        const valueStart = selectorIndex;

                        while (
                            selectorIndex < selector.length &&
                            !isWhitespace(selector.charCodeAt(selectorIndex)) &&
                            selector.charCodeAt(selectorIndex) !==
                                CharCode.RightSquareBracket
                        ) {
                            selectorIndex +=
                                // Skip next character if it is escaped
                                selector.charCodeAt(selectorIndex) ===
                                CharCode.BackSlash
                                    ? 2
                                    : 1;
                        }

                        value = unescapeCSS(
                            selector.slice(valueStart, selectorIndex),
                        );
                    }

                    stripWhitespace(0);

                    // See if we have a force ignore flag
                    switch (selector.charCodeAt(selectorIndex) | 0x20) {
                        // If the forceIgnore flag is set (either `i` or `s`), use that value
                        case CharCode.LowerI: {
                            ignoreCase = true;
                            stripWhitespace(1);
                            break;
                        }
                        case CharCode.LowerS: {
                            ignoreCase = false;
                            stripWhitespace(1);
                            break;
                        }
                    }
                }

                if (
                    selector.charCodeAt(selectorIndex) !==
                    CharCode.RightSquareBracket
                ) {
                    throw new Error("Attribute selector didn't terminate");
                }

                selectorIndex += 1;

                const attributeSelector: AttributeSelector = {
                    type: SelectorType.Attribute,
                    name,
                    action,
                    value,
                    namespace,
                    ignoreCase,
                };

                tokens.push(attributeSelector);
                break;
            }
            case CharCode.Colon: {
                if (selector.charCodeAt(selectorIndex + 1) === CharCode.Colon) {
                    tokens.push({
                        type: SelectorType.PseudoElement,
                        name: getName(2).toLowerCase(),
                        data:
                            selector.charCodeAt(selectorIndex) ===
                            CharCode.LeftParenthesis
                                ? unescapeCSS(readValueWithParenthesis())
                                : null,
                    });
                    break;
                }

                const name = getName(1).toLowerCase();

                if (pseudosToPseudoElements.has(name)) {
                    tokens.push({
                        type: SelectorType.PseudoElement,
                        name,
                        data: null,
                    });
                    break;
                }

                const canRecover =
                    isForgiving && (name === "is" || name === "where");
                let data: DataType = null;

                if (
                    selector.charCodeAt(selectorIndex) ===
                    CharCode.LeftParenthesis
                ) {
                    if (unpackPseudos.has(name)) {
                        if (
                            !canRecover &&
                            isQuote(selector.charCodeAt(selectorIndex + 1))
                        ) {
                            throw new Error(
                                `Pseudo-selector ${name} cannot be quoted`,
                            );
                        }

                        data = [];
                        stripWhitespace(1);

                        if (selectorIndex === selector.length) {
                            throw new Error(
                                `Missing closing parenthesis in :${name} (${selector})`,
                            );
                        }
                    } else {
                        data = readValueWithParenthesis();
                        const quot = data.charCodeAt(0);

                        data =
                            stripQuotesFromPseudos.has(name) &&
                            quot === data.charCodeAt(data.length - 1) &&
                            isQuote(quot)
                                ? unescapeCSSString(data.slice(1, -1))
                                : unescapeCSS(data);
                    }
                }

                tokens.push({ type: SelectorType.Pseudo, name, data });

                if (Array.isArray(data)) {
                    stack.push({
                        subselects,
                        tokens,
                        name,
                        forgiving: canRecover,
                        insideForgiving:
                            canRecover ||
                            stack.at(-1)?.insideForgiving === true,
                    });
                    subselects = data;
                    tokens = [];
                }

                break;
            }
            case CharCode.Comma: {
                finalizeSubselector();
                tokens = [];
                stripWhitespace(1);
                break;
            }
            default: {
                if (selector.startsWith("/*", selectorIndex)) {
                    const endIndex = selector.indexOf("*/", selectorIndex + 2);

                    if (endIndex === -1) {
                        throw new Error("Comment was not terminated");
                    }

                    selectorIndex = endIndex + 2;

                    // Remove whitespace at the start or after a traversal
                    if (
                        tokens.length === 0 ||
                        isTraversal(tokens[tokens.length - 1])
                    ) {
                        stripWhitespace(0);
                    }

                    break;
                }

                let namespace = null;
                let name: string;

                if (firstChar === CharCode.Asterisk) {
                    selectorIndex += 1;
                    name = "*";
                } else if (firstChar === CharCode.Pipe) {
                    name = "";

                    if (
                        selector.charCodeAt(selectorIndex + 1) === CharCode.Pipe
                    ) {
                        addTraversal(SelectorType.ColumnCombinator);
                        stripWhitespace(2);
                        break;
                    }
                } else if (reName.test(selector.slice(selectorIndex))) {
                    name = getName(0);
                } else if (
                    stack.length > 0 &&
                    firstChar === CharCode.RightParenthesis
                ) {
                    // The nested selectors end here, continue with the outer one.
                    finalizeSubselector();
                    ({ subselects, tokens } = stack[stack.length - 1]);
                    stack.pop();
                    selectorIndex += 1;
                    break;
                } else {
                    return false;
                }

                if (
                    selector.charCodeAt(selectorIndex) === CharCode.Pipe &&
                    selector.charCodeAt(selectorIndex + 1) !== CharCode.Pipe
                ) {
                    namespace = name;
                    if (
                        selector.charCodeAt(selectorIndex + 1) ===
                        CharCode.Asterisk
                    ) {
                        name = "*";
                        selectorIndex += 2;
                    } else {
                        name = getName(1);
                    }
                }

                tokens.push(
                    name === "*"
                        ? { type: SelectorType.Universal, namespace }
                        : { type: SelectorType.Tag, name, namespace },
                );
            }
        }
        return true;
    }

    while (selectorIndex < selector.length) {
        const start = selectorIndex;
        try {
            if (didConsumeToken()) continue;
            if (!stack.at(-1)?.insideForgiving) break;
            throw new Error(
                `Unmatched selector: ${selector.slice(selectorIndex)}`,
            );
        } catch (error) {
            if (!isForgiving) throw error;
            // A failed closing token belongs to the enclosing branch.
            const depth = stack.length;
            const isClosing =
                selector.charCodeAt(start) === CharCode.RightParenthesis;
            while (
                stack.length > 0 &&
                ((isClosing && stack.length === depth) ||
                    !stack[stack.length - 1].forgiving)
            ) {
                ({ subselects } = stack[stack.length - 1]);
                stack.pop();
            }
            if (stack.length === 0) throw error;
            const end = branchEnd(selector, start, depth - stack.length);
            if (end <= start) throw error;
            tokens = [];
            selectorIndex = end;
        }
    }

    finalizeSubselector();

    if (stack.length > 0) {
        throw new Error(
            `Missing closing parenthesis in :${stack[stack.length - 1].name} (${selector})`,
        );
    }

    return selectorIndex;
}
