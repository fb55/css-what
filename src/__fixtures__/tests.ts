/* oxlint-disable max-lines -- One table of selectors and their tokens. */
import {
    AttributeAction,
    IgnoreCaseMode,
    type Selector,
    SelectorType,
    // oxlint-disable-next-line import/no-relative-parent-imports -- The table uses the token types of the source.
} from "../types.js";

export const tests: [
    selector: string,
    expected: Selector[][],
    message: string,
][] = [
    ["", [], "Empty selector"],

    // Traversal
    [
        "div\t \n \tdiv",
        [
            [
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "div",
                },
                {
                    type: SelectorType.Descendant,
                },
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "div",
                },
            ],
        ],
        "descendant /w whitespace",
    ],
    [
        "p < div",
        [
            [
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "p",
                },
                {
                    type: SelectorType.Parent,
                },
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "div",
                },
            ],
        ],
        "parent",
    ],

    // Escaped whitespace
    [
        String.raw`#\  > a `,
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Equals,
                    name: "id",
                    ignoreCase: IgnoreCaseMode.QuirksMode,
                    value: " ",
                },
                {
                    type: SelectorType.Child,
                },
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "a",
                },
            ],
        ],
        "Space between escaped space and combinator",
    ],
    [
        String.raw`\1d306\01d306`,
        [
            [
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "\u{1D306}\u{1D306}",
                },
            ],
        ],
        "Numeric escape (outside BMP)",
    ],

    // Attributes
    [
        '[href *= "google"]',
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    name: "href",
                    ignoreCase: IgnoreCaseMode.Unknown,
                    action: AttributeAction.Any,
                    value: "google",
                },
            ],
        ],
        "quoted attribute with spaces",
    ],
    [
        String.raw`[name=foo\[bar\]]`,
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    name: "name",
                    ignoreCase: IgnoreCaseMode.Unknown,
                    action: AttributeAction.Equals,
                    value: "foo[bar]",
                },
            ],
        ],
        "attribute with escaped square brackets",
    ],
    [
        String.raw`[xml\:test]`,
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    name: "xml:test",
                    action: AttributeAction.Exists,
                    value: "",
                    ignoreCase: IgnoreCaseMode.Unknown,
                },
            ],
        ],
        "escaped attribute",
    ],
    [
        `*[xml:lang|="es"]`,
        [
            [
                {
                    type: SelectorType.Universal,
                    namespace: null,
                },
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    name: "xml:lang",
                    action: AttributeAction.Hyphen,
                    value: "es",
                    ignoreCase: IgnoreCaseMode.Unknown,
                },
            ],
        ],
        "attribute with unescaped colon and hyphen action",
    ],

    // Class names with special characters (Tailwind CSS-style)
    [
        String.raw`.before\:bottom-1\/2`,
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Element,
                    name: "class",
                    ignoreCase: IgnoreCaseMode.QuirksMode,
                    value: "before:bottom-1/2",
                },
            ],
        ],
        "class with escaped colon and slash",
    ],
    [
        String.raw`.bg-\[hsl\(227\,91\%\,65\%\)\;\]`,
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Element,
                    name: "class",
                    ignoreCase: IgnoreCaseMode.QuirksMode,
                    value: "bg-[hsl(227,91%,65%);]",
                },
            ],
        ],
        "class with escaped brackets, parentheses, commas, and semicolons",
    ],
    [
        String.raw`.\#foo`,
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Element,
                    name: "class",
                    ignoreCase: IgnoreCaseMode.QuirksMode,
                    value: "#foo",
                },
            ],
        ],
        "class with escaped hash",
    ],
    [
        String.raw`\0 a`,
        [
            [
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "\u{FFFD}a",
                },
            ],
        ],
        "null escape replaced with U+FFFD",
    ],
    [
        String.raw`\110000 a`,
        [
            [
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "\u{FFFD}a",
                },
            ],
        ],
        "out-of-range escape replaced with U+FFFD",
    ],
    [
        String.raw`\d800 x`,
        [
            [
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "\u{FFFD}x",
                },
            ],
        ],
        "surrogate escape replaced with U+FFFD",
    ],
    [
        "ab\\",
        [
            [
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "ab\u{FFFD}",
                },
            ],
        ],
        "trailing backslash at EOF replaced with U+FFFD",
    ],

    // Pseudo elements
    [
        "::foo",
        [
            [
                {
                    type: SelectorType.PseudoElement,
                    name: "foo",
                    data: null,
                },
            ],
        ],
        "pseudo-element",
    ],
    [
        "::foo(bar())",
        [
            [
                {
                    type: SelectorType.PseudoElement,
                    name: "foo",
                    data: "bar()",
                },
            ],
        ],
        "pseudo-element",
    ],

    // Pseudo selectors
    [
        String.raw`:contains("(a((foo\\\))))")`,
        [
            [
                {
                    type: SelectorType.Pseudo,
                    name: "contains",
                    data: String.raw`(a((foo\))))`,
                },
            ],
        ],
        "pseudo selector with escaped data",
    ],
    [
        String.raw`:contains(\'a\')`,
        [
            [
                {
                    type: SelectorType.Pseudo,
                    name: "contains",
                    data: "'a'",
                },
            ],
        ],
        "pseudo selector with escaped single quotes",
    ],
    [
        ':contains("(foo)")',
        [
            [
                {
                    type: SelectorType.Pseudo,
                    name: "contains",
                    data: "(foo)",
                },
            ],
        ],
        "pseudo selector with data",
    ],

    // Multiple selectors
    [
        "a , b",
        [
            [
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "a",
                },
            ],
            [
                {
                    type: SelectorType.Tag,
                    namespace: null,
                    name: "b",
                },
            ],
        ],
        "multiple selectors",
    ],

    /*
     * Bad attributes (taken from Sizzle)
     * https://github.com/jquery/sizzle/blob/af163873d7cdfc57f18b16c04b1915209533f0b1/test/unit/selector.js#L602-L651
     */
    [
        "[id=types_all]",
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Equals,
                    name: "id",
                    ignoreCase: IgnoreCaseMode.Unknown,
                    value: "types_all",
                },
            ],
        ],
        "Underscores don't need escaping",
    ],
    [
        String.raw`[data-attr='\'']`,
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Equals,
                    name: "data-attr",
                    value: "'",
                    ignoreCase: IgnoreCaseMode.Unknown,
                },
            ],
        ],
        "Quoted quote",
    ],
    [
        "[data-attr='\\5C\t\\\\']",
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Equals,
                    name: "data-attr",
                    value: String.raw`\\`,
                    ignoreCase: IgnoreCaseMode.Unknown,
                },
            ],
        ],
        "Quoted backslash backslash (numeric escape with trailing tab)",
    ],
    [
        String.raw`[data-attr='\01D306A']`,
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Equals,
                    name: "data-attr",
                    value: "\u{1D306}A",
                    ignoreCase: IgnoreCaseMode.Unknown,
                },
            ],
        ],
        "Long numeric escape (non-BMP)",
    ],
    [
        String.raw`[data-attr=\31 23\. i]`,
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Equals,
                    name: "data-attr",
                    value: "123.",
                    ignoreCase: IgnoreCaseMode.IgnoreCase,
                },
            ],
        ],
        "Unquoted numeric escape with trailing space, and a space that ends the value",
    ],
    [
        String.raw`[data-attr=\31 i]`,
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Equals,
                    name: "data-attr",
                    value: "1i",
                    ignoreCase: IgnoreCaseMode.Unknown,
                },
            ],
        ],
        "Unquoted numeric escape with trailing space, followed by an `i`",
    ],
    [
        String.raw`[data-attr=\31 2\33  i]`,
        [
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Equals,
                    name: "data-attr",
                    value: "123",
                    ignoreCase: IgnoreCaseMode.IgnoreCase,
                },
            ],
        ],
        "Unquoted numeric escape with two trailing spaces, followed by a flag",
    ],
    [
        "sVg|fOo[baR]",
        [
            [
                {
                    name: "fOo",
                    type: SelectorType.Tag,
                    namespace: "sVg",
                },
                {
                    action: AttributeAction.Exists,
                    name: "baR",
                    type: SelectorType.Attribute,
                    namespace: null,
                    value: "",
                    ignoreCase: IgnoreCaseMode.Unknown,
                },
            ],
        ],
        "Mixed case namespace, tag and attribute name",
    ],

    // Namespaces
    [
        "|bar",
        [
            [
                {
                    name: "bar",
                    type: SelectorType.Tag,
                    namespace: "",
                },
            ],
        ],
        "without namespace",
    ],
    [
        "[foo|bar='baz' i]",
        [
            [
                {
                    action: AttributeAction.Equals,
                    ignoreCase: IgnoreCaseMode.IgnoreCase,
                    name: "bar",
                    type: SelectorType.Attribute,
                    namespace: "foo",
                    value: "baz",
                },
            ],
        ],
        "basic attribute namespace, equality",
    ],
    [
        "[type='a' S]",
        [
            [
                {
                    action: AttributeAction.Equals,
                    ignoreCase: IgnoreCaseMode.CaseSensitive,
                    name: "type",
                    type: SelectorType.Attribute,
                    value: "a",
                    namespace: null,
                },
            ],
        ],
        "case-sensitive attribute selector",
    ],
    [
        "fOo||bar",
        [
            [
                {
                    name: "fOo",
                    namespace: null,
                    type: SelectorType.Tag,
                },
                {
                    type: SelectorType.ColumnCombinator,
                },
                {
                    name: "bar",
                    namespace: null,
                    type: SelectorType.Tag,
                },
            ],
        ],
        "column combinator without whitespace",
    ],
];
