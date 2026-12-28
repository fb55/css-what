import { attributeActionPrefixes, stripQuotesFromPseudos } from "./parse.js";
import { AttributeAction, type Selector, SelectorType } from "./types.js";

const attribValueChars = ["\\", '"'];
const pseudoValueChars = [...attribValueChars, "(", ")"];

const charsToEscapeInAttributeValue = new Set(
    attribValueChars.map((c) => c.charCodeAt(0)),
);
const charsToEscapeInPseudoValue = new Set(
    pseudoValueChars.map((c) => c.charCodeAt(0)),
);
const charsToEscapeInPairedValue = new Set(["\\".charCodeAt(0)]);
const charsToEscapeInName = new Set(
    [
        ...pseudoValueChars,
        "~",
        "^",
        "$",
        "*",
        "+",
        "!",
        "|",
        ":",
        "[",
        "]",
        " ",
        ".",
        "%",
        "'",
        "#",
        ">",
        "<",
        "/",
        ",",
        ";",
        "=",
        "&",
        "?",
        "@",
        "`",
        "{",
        "}",
    ].map((c) => c.charCodeAt(0)),
);
// A raw U+0080 to U+00AF after the first character can end a name early.
for (let code = 0x80; code < 0xb0; code++) {
    charsToEscapeInName.add(code);
}
const pseudosWithNumericArguments = new Set([
    "nth-child",
    "nth-last-child",
    "nth-of-type",
    "nth-last-of-type",
    "nth-col",
    "nth-last-col",
    "heading",
    // Positional pseudo-classes from jQuery take an integer index.
    "eq",
    "nth",
    "lt",
    "gt",
]);

/**
 * Turns `selector` back into a string.
 * @param selector Selector to stringify.
 */
export function stringify(selector: Selector[][]): string {
    let result = "";
    // Nested selectors (eg. in `:is(…)`) are added to this stack.
    const stack = [{ selector, group: 0, index: 0 }];

    while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        const tokens = frame.selector[frame.group];

        if (frame.group === frame.selector.length) {
            stack.pop();

            if (stack.length > 0) {
                result += ")";
            }
        } else if (frame.index === tokens.length) {
            frame.index = 0;

            if (++frame.group < frame.selector.length) {
                result += ", ";
            }
        } else {
            const token = tokens[frame.index];
            result += stringifyToken(token, frame.index, tokens);

            if (
                token.type === SelectorType.Pseudo &&
                Array.isArray(token.data)
            ) {
                stack.push({ selector: token.data, group: 0, index: 0 });
            }

            frame.index++;
        }
    }

    return result;
}

function stringifyToken(
    token: Selector,
    index: number,
    array: Selector[],
): string {
    switch (token.type) {
        // Simple types
        case SelectorType.Child: {
            return index === 0 ? "> " : " > ";
        }
        case SelectorType.Parent: {
            return index === 0 ? "< " : " < ";
        }
        case SelectorType.Sibling: {
            return index === 0 ? "~ " : " ~ ";
        }
        case SelectorType.Adjacent: {
            return index === 0 ? "+ " : " + ";
        }
        case SelectorType.Descendant: {
            return " ";
        }
        case SelectorType.ColumnCombinator: {
            return index === 0 ? "|| " : " || ";
        }
        case SelectorType.Universal: {
            // Return an empty string if the selector isn't needed.
            return token.namespace === "*" &&
                index + 1 < array.length &&
                "name" in array[index + 1]
                ? ""
                : `${getNamespace(token.namespace)}*`;
        }

        case SelectorType.Tag: {
            return getNamespacedName(token);
        }

        case SelectorType.PseudoElement: {
            return `::${escapeName(token.name, charsToEscapeInName)}${
                token.data === null
                    ? ""
                    : `(${escapeName(token.data, getArgumentCharsToEscape(token.data))})`
            }`;
        }

        case SelectorType.Pseudo: {
            /*
             * The parser drops matching quotes around a `:contains()`
             * argument. `"` is always escaped; escape a leading `'` too.
             */
            return `:${escapeName(token.name, charsToEscapeInName)}${
                token.data === null
                    ? ""
                    : typeof token.data === "string"
                      ? `(${
                            stripQuotesFromPseudos.has(token.name) &&
                            token.data.startsWith("'") &&
                            token.data.endsWith("'")
                                ? "\\"
                                : ""
                        }${escapeName(
                            token.data,
                            stripQuotesFromPseudos.has(token.name)
                                ? charsToEscapeInPseudoValue
                                : getArgumentCharsToEscape(token.data),
                            !(
                                pseudosWithNumericArguments.has(token.name) ||
                                stripQuotesFromPseudos.has(token.name)
                            ),
                        )})`
                      : "("
            }`;
        }

        case SelectorType.Attribute: {
            if (
                token.name === "id" &&
                token.action === AttributeAction.Equals &&
                token.ignoreCase === "quirks" &&
                !token.namespace
            ) {
                return `#${escapeName(token.value, charsToEscapeInName)}`;
            }
            if (
                token.name === "class" &&
                token.action === AttributeAction.Element &&
                token.ignoreCase === "quirks" &&
                !token.namespace
            ) {
                return `.${escapeName(token.value, charsToEscapeInName)}`;
            }

            const name = getNamespacedName(token);

            if (token.action === AttributeAction.Exists) {
                return `[${name}]`;
            }

            const prefix = attributeActionPrefixes.get(token.action);
            if (prefix === undefined) throw new Error("Shouldn't be here");

            return `[${name}${prefix}="${escapeName(
                token.value,
                charsToEscapeInAttributeValue,
                false,
            )}"${
                token.ignoreCase === null ? "" : token.ignoreCase ? " i" : " s"
            }]`;
        }
    }
}

/**
 * Paired parentheses and quotes are part of the argument's syntax, eg. in
 * `:nth-child(2 of :not(.a))`. Escaping them would change its meaning.
 * @param data Argument to check.
 */
function getArgumentCharsToEscape(data: string): Set<number> {
    let depth = 0;
    let quote = "";

    for (const char of data) {
        if (char === "(" || char === ")") {
            depth += char === "(" ? 1 : -1;
            // The parser also counts parentheses inside of quotes.
            if (depth < 0 || quote !== "") return charsToEscapeInPseudoValue;
        } else if (char === quote) {
            quote = "";
        } else if (quote === "" && (char === '"' || char === "'")) {
            quote = char;
        }
    }

    return depth === 0 && quote === ""
        ? charsToEscapeInPairedValue
        : charsToEscapeInPseudoValue;
}

function getNamespacedName(token: {
    name: string;
    namespace: string | null;
}): string {
    return `${getNamespace(token.namespace)}${escapeName(
        token.name,
        charsToEscapeInName,
    )}`;
}

function getNamespace(namespace: string | null): string {
    return namespace === null
        ? ""
        : `${
              namespace === "*"
                  ? "*"
                  : escapeName(namespace, charsToEscapeInName)
          }|`;
}

function escapeName(
    name: string,
    charsToEscape: Set<number>,
    shouldEscapeLeadingDigits = true,
): string {
    let lastIndex = 0;
    let escapedName = "";

    for (let index = 0; index < name.length; index++) {
        const code = name.charCodeAt(index);
        const isDigit = code >= 0x30 && code <= 0x39;

        // Hex-escape: null (as FFFD), control chars, DEL, and leading digit/lone hyphen cases
        const isNeedsHex =
            code <= 0x1f ||
            code === 0x7f ||
            (shouldEscapeLeadingDigits &&
                ((isDigit &&
                    (index === 0 ||
                        (index === 1 && name.charCodeAt(0) === 0x2d))) ||
                    (index === 0 && code === 0x2d && name.length === 1)));

        const escaped = isNeedsHex
            ? `\\${code === 0x00 ? "fffd" : code.toString(16)} `
            : charsToEscape.has(code)
              ? `\\${name.charAt(index)}`
              : undefined;

        if (escaped !== undefined) {
            escapedName += name.slice(lastIndex, index) + escaped;
            lastIndex = index + 1;
        }
    }

    return escapedName.length > 0 ? escapedName + name.slice(lastIndex) : name;
}
