/* oxlint-disable max-lines -- The selector parser and its local helpers share one input position. */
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
    // oxlint-disable-next-line require-unicode-regexp -- `[\u0080-\uFFFF]` with `u` stops matching non-BMP characters, and escapes read one UTF-16 code unit.
    /^[^#\\{}@(]?(?:\\(?:[\da-fA-F]{1,6}(?:\r\n|[ \t\n\f\r])?|.|$)|[\w\u0080-\uFFFF-])+/;
// oxlint-disable-next-line prefer-named-capture-group, require-unicode-regexp -- `funescape` reads the groups by position, named groups would add an object to every call, and escapes read one UTF-16 code unit.
const reEscape = /\\([\da-f]{1,6}(?:\r\n|[ \t\n\f\r])?|(\s)|.|$)/gi;

enum CharCode {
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

const actionTypes: Map<number, AttributeAction> = new Map();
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
 * @returns Whether `selector` is a traversal.
 */
// oxlint-disable-next-line typescript/consistent-return -- Every type of token returns; TypeScript checks that none is missing.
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

/**
 * Checks for the word `of`, as in `:nth-child(An+B of S)`.
 * TODO(next major): Hand over `S` as parsed tokens, then nobody has to look for it.
 * @param name Name of the pseudo-class.
 * @param data Argument of the pseudo-class, without escapes in `An+B of`.
 * @returns Whether `data` has the word.
 */
export function hasOfSelector(name: string, data: string): boolean {
    return (
        (name === "nth-child" || name === "nth-last-child") &&
        /\bof\b/iu.test(data)
    );
}

function funescape(
    _match: string,
    escaped: string,
    escapedWhitespace?: string,
) {
    // A backslash at EOF (an empty escape) is a parse error → U+FFFD.
    if (escaped === "") {
        return "\u{FFFD}";
    }

    const codePoint = Number.parseInt(escaped, 16);

    // NaN means non-codepoint (e.g., \X where X is not hex)
    if (Number.isNaN(codePoint) || escapedWhitespace !== undefined) {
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

    return cssString.replace(reEscape, funescape);
}

/**
 * A comment, a name with its escapes, or any other character. The `$` keeps the
 * time linear.
 */
const reArgumentPart = new RegExp(
    String.raw`/\*[^]*?(?:\*/|$)|(?:${reEscape.source}|[\w\u{80}-\u{10FFFF}-])+|[^]`,
    "giu",
);

/**
 * Decodes the argument of a pseudo-class. In `An+B of S`, `S` is a selector, so
 * its escapes have to stay: `.a\:b` and `.a:b` are different selectors.
 * @param name Name of the pseudo-class.
 * @param argument Argument as written.
 * @returns The decoded argument, with `S` as written.
 */
function unescapeArgument(name: string, argument: string): string {
    const unescaped = unescapeCSS(argument);
    if (!hasOfSelector(name, unescaped)) return unescaped;

    let formula = "";

    for (const { 0: part, index } of argument.matchAll(reArgumentPart)) {
        // A comment is white space. `parse` counts a parenthesis in it, so that stays.
        const text = /^\/\*[^()]*$/u.test(part) ? " " : unescapeCSS(part);

        if (text.toLowerCase() === "of") {
            const selector = argument.slice(index + part.length);

            return /^(?:[\dn\s+-]|even|odd)*$/iu.test(formula)
                ? `${formula}${text}${/^\s/u.test(selector) ? "" : " "}${selector}`
                : argument;
        }

        formula += text;
    }

    return argument;
}

/**
 * Finds the end of an escape. The whitespace after a hex escape belongs to it.
 * @param selector Selector with the escape.
 * @param index Index of the escape's backslash.
 * @returns The index after the escape.
 */
function getEscapeEnd(selector: string, index: number) {
    // The pattern matches at every backslash.
    reEscape.lastIndex = index;
    reEscape.test(selector);
    return reEscape.lastIndex;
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
        c === CharCode.Space ||
        c === CharCode.Tab ||
        c === CharCode.NewLine ||
        c === CharCode.FormFeed ||
        c === CharCode.CarriageReturn
    );
}

/**
 * Finds the `)` that ends an argument.
 * @param text Text to search.
 * @param start Index after the `(` of the argument.
 * @returns Index of the `)`, or -1 if there is none.
 */
export function findClosingParenthesis(text: string, start: number): number {
    let depth = 1;

    for (let index = start; index < text.length; index++) {
        const code = text.charCodeAt(index);

        if (code === CharCode.BackSlash) {
            // Skip next character
            index++;
        } else if (code === CharCode.LeftParenthesis) {
            depth++;
        } else if (code === CharCode.RightParenthesis && --depth === 0) {
            return index;
        }
    }

    return -1;
}

/**
 * Parses `selector`.
 * @param selector Selector to parse.
 * @returns Returns a two-dimensional array.
 * The first dimension represents selectors separated by commas (eg. `sub1, sub2`),
 * the second contains the relevant tokens for that selector.
 */
// oxlint-disable-next-line complexity, max-lines-per-function, max-statements -- The token cases share the input position and the pending selectors.
export function parse(selector: string): Selector[][] {
    let selectorIndex = 0;
    let subselects: Selector[][] = [];
    let tokens: Selector[] = [];

    function getName(offset: number): string {
        const match = reName.exec(selector.slice(selectorIndex + offset));

        if (!match) {
            throw new Error(
                `Expected name, found ${selector.slice(selectorIndex)}`,
            );
        }

        const [name] = match;
        selectorIndex += offset + name.length;
        return unescapeCSS(name);
    }

    function skipComment() {
        const endIndex = selector.indexOf("*/", selectorIndex + 2);

        if (endIndex === -1) {
            throw new Error("Comment was not terminated");
        }

        selectorIndex = endIndex + 2;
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
        const start = ++selectorIndex;
        selectorIndex = findClosingParenthesis(selector, start);
        if (selectorIndex === -1) throw new Error("Parenthesis not matched");
        return selector.slice(start, selectorIndex++);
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

    /** Finish the current selector without trailing whitespace. */
    function finalizeSubselector() {
        if (tokens.at(-1)?.type === SelectorType.Descendant) {
            tokens.pop();
        }

        if (tokens.length === 0) {
            throw new Error("Empty sub-selector");
        }

        subselects.push(tokens);
    }

    stripWhitespace(0);

    if (selector.length === selectorIndex) {
        return subselects;
    }

    // Enclosing selectors of the nested pseudos (eg. `:is(…)`) being parsed.
    const stack: {
        subselects: Selector[][];
        tokens: Selector[];
        name: string;
    }[] = [];

    // oxlint-disable-next-line no-labels -- `break loop` leaves the loop from inside its switch.
    loop: while (selectorIndex < selector.length) {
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

                // oxlint-disable-next-line init-declarations -- The branches below assign the name.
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

                if (possibleAction !== undefined) {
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
                            selectorIndex =
                                // Skip all of an escape, which can hold a space
                                selector.charCodeAt(selectorIndex) ===
                                CharCode.BackSlash
                                    ? getEscapeEnd(selector, selectorIndex)
                                    : selectorIndex + 1;
                        }

                        value = unescapeCSS(
                            selector.slice(valueStart, selectorIndex),
                        );
                    }

                    stripWhitespace(0);

                    // See if we have a force ignore flag
                    // oxlint-disable-next-line no-bitwise -- `| 0x20` lowercases an ASCII letter.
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

                let data: DataType = null;

                if (
                    selector.charCodeAt(selectorIndex) ===
                    CharCode.LeftParenthesis
                ) {
                    if (unpackPseudos.has(name)) {
                        if (isQuote(selector.charCodeAt(selectorIndex + 1))) {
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

                        if (
                            isQuote(quot) &&
                            quot === data.charCodeAt(data.length - 1) &&
                            stripQuotesFromPseudos.has(name)
                        ) {
                            data = unescapeCSSString(data.slice(1, -1));
                        } else if (/\\|of/iu.test(data)) {
                            // Without an escape or `of`, it is decoded already.
                            data = unescapeArgument(name, data);
                        }
                    }
                }

                tokens.push({ type: SelectorType.Pseudo, name, data });

                if (Array.isArray(data)) {
                    stack.push({ subselects, tokens, name });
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
                    skipComment();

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
                // oxlint-disable-next-line init-declarations -- The branches below assign the name.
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
                    // oxlint-disable-next-line no-labels -- The selector ends here.
                    break loop;
                }

                while (selector.startsWith("/*", selectorIndex)) {
                    skipComment();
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

                const last = tokens.at(-1);

                if (last && !isTraversal(last)) {
                    throw new Error(
                        "Did not expect a type selector after another simple selector.",
                    );
                }

                tokens.push(
                    name === "*"
                        ? { type: SelectorType.Universal, namespace }
                        : { type: SelectorType.Tag, name, namespace },
                );
            }
        }
    }

    finalizeSubselector();

    if (stack.length > 0) {
        throw new Error(
            `Missing closing parenthesis in :${stack[stack.length - 1].name} (${selector})`,
        );
    }

    if (selectorIndex < selector.length) {
        throw new Error(`Unmatched selector: ${selector.slice(selectorIndex)}`);
    }

    return subselects;
}
