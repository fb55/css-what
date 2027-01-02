import {
    argumentSources,
    attributeActionPrefixes,
    stripQuotesFromPseudos,
} from "./parse.js";
import {
    AttributeAction,
    type PseudoElement,
    type PseudoSelector,
    type Selector,
    SelectorType,
} from "./types.js";

const attribValueChars = ["\\", '"'];
const pseudoValueChars = [...attribValueChars, "(", ")"];

const charsToEscapeInAttributeValue = new Set(
    attribValueChars.map((c) => c.charCodeAt(0)),
);
const charsToEscapeInPseudoValue = new Set(
    pseudoValueChars.map((c) => c.charCodeAt(0)),
);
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
// Kept escaped: css-what 8.1.0 and earlier end a name at a raw U+0080 to U+00AF.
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
 * @returns The selector as CSS.
 */
// oxlint-disable-next-line max-statements -- One loop walks the nested selectors without recursion.
export function stringify(selector: Selector[][]): string {
    let result = "";
    // Nested selectors (eg. in `:is(…)`) are added to this stack.
    const stack = [{ group: 0, index: 0, selector }];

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
                stack.push({ group: 0, index: 0, selector: token.data });
            }

            frame.index++;
        }
    }

    return result;
}

// oxlint-disable-next-line complexity, max-statements, max-lines-per-function, typescript/consistent-return -- One case per token type; TypeScript checks that none is missing.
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
                    : `(${getArgumentSource(token) ?? escapeName(token.data, charsToEscapeInPseudoValue)})`
            }`;
        }

        case SelectorType.Pseudo: {
            if (!stripQuotesFromPseudos.has(token.name)) {
                const source = getArgumentSource(token);
                if (source !== undefined) {
                    return `:${escapeName(token.name, charsToEscapeInName)}(${source})`;
                }
            }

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
                            charsToEscapeInPseudoValue,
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
                // oxlint-disable-next-line typescript/strict-boolean-expressions -- An empty namespace means none, as `null` does.
                !token.namespace
            ) {
                return `#${escapeName(token.value, charsToEscapeInName)}`;
            }
            if (
                token.name === "class" &&
                token.action === AttributeAction.Element &&
                token.ignoreCase === "quirks" &&
                // oxlint-disable-next-line typescript/strict-boolean-expressions -- An empty namespace means none, as `null` does.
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
                // oxlint-disable-next-line typescript/strict-boolean-expressions -- `true` and `"quirks"` both mean ` i`.
                token.ignoreCase === null ? "" : token.ignoreCase ? " i" : " s"
            }]`;
        }
    }
}

/**
 * The argument of a parsed token as it was written, unless it was changed.
 * @param token Token to look up.
 */
function getArgumentSource(
    token: PseudoElement | PseudoSelector,
): string | undefined {
    const argument = argumentSources.get(token);
    return argument?.data === token.data ? argument.source : undefined;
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

// These identifiers are safe in all three escaping contexts.
const simpleName = /^[a-zA-Z_][\w-]*$/u;

// oxlint-disable-next-line max-statements -- One loop reads the name, with its state in locals.
function escapeName(
    name: string,
    charsToEscape: Set<number>,
    shouldEscapeLeadingDigits = true,
): string {
    // For short names, the loop below costs less than a regular expression.
    if (name.length > 4 && simpleName.test(name)) return name;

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
