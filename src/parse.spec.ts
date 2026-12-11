import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tests } from "./__fixtures__/tests.js";
import { parse } from "./parse.js";
import {
    AttributeAction,
    IgnoreCaseMode,
    type Selector,
    SelectorType,
} from "./types.js";

const broken = [
    "[",
    "(",
    "{",
    "()",
    "<>",
    "{}",
    ",",
    ",a",
    "a,",
    "[id=012345678901234567890123456789",
    "input[name=foo b]",
    "input[name!foo]",
    "input[name|]",
    "input[name=']",
    "input[name=foo[baz]]",
    ':has("p")',
    ":has(p",
    ":foo(p()",
    "#",
    "##foo",
    "/*",
];

describe("Parse", () => {
    it.each(tests)("%s", (selector, expected) => {
        expect(parse(selector)).toStrictEqual(expected);
    });

    describe("Collected selectors (qwery, sizzle, nwmatcher)", () => {
        const out: Record<string, unknown> = JSON.parse(
            readFileSync(`${__dirname}/__fixtures__/out.json`, "utf8"),
        );
        it.each(Object.entries(out))("%s", (selector, expected) => {
            expect(parse(selector)).toStrictEqual(expected);
        });
    });

    it.each(broken)("should not parse — %s", (selector) => {
        expect(() => parse(selector)).toThrow(Error);
    });

    it("should not start a name with a brace", () => {
        expect(() => parse("{x")).toThrow(Error);
        expect(() => parse(".sandbox }body{background:red}x")).toThrow(
            "Unmatched selector: }body{background:red}x",
        );
    });

    it("should not start a name with an at sign", () => {
        expect(() => parse("@media")).toThrow(Error);
        expect(parse(String.raw`\@media`)).toEqual([
            [{ name: "@media", namespace: null, type: "tag" }],
        ]);
    });

    it("should not continue a compound with an opening parenthesis", () => {
        expect(() => parse("div(x")).toThrow("Unmatched selector: (x");
        expect(parse(String.raw`div\(x`)).toEqual([
            [{ name: "div(x", namespace: null, type: "tag" }],
        ]);
    });

    it("should not start a name with an opening parenthesis", () => {
        expect(() => parse("ns|(x")).toThrow("Expected name, found |(x");
        expect(parse(String.raw`ns|\(x`)).toEqual([
            [{ name: "(x", namespace: "ns", type: "tag" }],
        ]);
    });

    it("should ignore comments", () => {
        expect(parse("/* comment1 */ /**/ foo /*comment2*/")).toEqual([
            [{ name: "foo", namespace: null, type: "tag" }],
        ]);

        expect(() => parse("/*/")).toThrowError("Comment was not terminated");
    });

    it("should support legacy pseudo-elements with single colon", () => {
        expect(parse(":before")).toEqual([
            [{ name: "before", data: null, type: "pseudo-element" }],
        ]);
    });

    it("should parse deeply nested pseudo-selectors", () => {
        const depth = 100_000;
        let [[token]] = parse(`${":is(".repeat(depth)}a${")".repeat(depth)}`);
        let levels = 0;

        while (
            token.type === SelectorType.Pseudo &&
            Array.isArray(token.data)
        ) {
            [[token]] = token.data;
            levels++;
        }

        expect(levels).toBe(depth);
        expect(token).toStrictEqual({
            type: "tag",
            name: "a",
            namespace: null,
        });
    });

    it("should report unclosed deeply nested pseudo-selectors", () => {
        const selector = `:not(${":has(".repeat(100_000)}a`;
        expect(() => parse(selector)).toThrow(
            `Missing closing parenthesis in :has (${selector})`,
        );
    });
});

const attribute = (value: string): Selector[][] => [
    [
        {
            type: SelectorType.Attribute,
            namespace: null,
            action: AttributeAction.Equals,
            name: "title",
            value,
            ignoreCase: IgnoreCaseMode.Unknown,
        },
    ],
];

const quotes = [
    ["double", '"'],
    ["single", "'"],
];

// Preprocessing (CSS Syntax 3, §3.3) turns CR, FF and CRLF into a newline.
const newlines = [
    ["LF", "\n"],
    ["CRLF", "\r\n"],
    ["CR", "\r"],
    ["FF", "\f"],
];

describe("Escapes in quoted attribute values", () => {
    /*
     * CSS Syntax 3 §4.3.5: a backslash followed by a newline is consumed and
     * adds nothing.
     */
    it.each(
        quotes.flatMap(([style, quote]) =>
            newlines.map(([newline, chars]) => [newline, style, quote, chars]),
        ),
    )(
        "should drop an escaped %s in %s-quoted values",
        (_newline, _style, quote, chars) => {
            expect(parse(`[title=${quote}a\\${chars}b${quote}]`)).toStrictEqual(
                attribute("ab"),
            );
        },
    );

    // CSS Syntax 3 §4.3.7: a hex escape consumes one whitespace after it.
    it.each(
        quotes.flatMap(([style, quote]) =>
            newlines.map(([newline, chars]) => [newline, style, quote, chars]),
        ),
    )(
        "should consume a %s after a hex escape in %s-quoted values",
        (_newline, _style, quote, chars) => {
            expect(
                parse(String.raw`[title=${quote}\41${chars}b${quote}]`),
            ).toStrictEqual(attribute("Ab"));
        },
    );

    const escapes = [
        ["an escaped backslash before a newline", "a\\\\\nb", "a\\\nb"],
        [
            "an escaped backslash before an escaped newline",
            "a\\\\\\\nb",
            String.raw`a\b`,
        ],
        ["an escaped double quote", String.raw`a\"b`, 'a"b'],
        ["a hex escape", String.raw`\41 b`, "Ab"],
        ["a six-digit hex escape before a CRLF", "\\000041\r\nb", "Ab"],
        ["a hex escape at the end", String.raw`\41`, "A"],
        ["a hex escape before two spaces", String.raw`\41  b`, "A b"],
        ["a hex escape before two CRs", "\\41\r\rb", "A\rb"],
        ["a hex escape before two LFs", "\\41\n\nb", "A\nb"],
        ["an escaped space", String.raw`a\ b`, "a b"],
    ];

    it.each(
        quotes.flatMap(([style, quote]) =>
            escapes.map(([description, content, value]) => [
                description,
                style,
                quote,
                content,
                value,
            ]),
        ),
    )(
        "should decode %s in %s-quoted values",
        (_description, _style, quote, content, value) => {
            expect(parse(`[title=${quote}${content}${quote}]`)).toStrictEqual(
                attribute(value),
            );
        },
    );
});

describe("Hex escapes followed by a newline", () => {
    // CSS Syntax 3 §4.3.7: a hex escape consumes one whitespace after it.
    const readers: [string, (name: string) => string, Selector][] = [
        [
            "a tag name",
            (name) => name,
            { type: SelectorType.Tag, name: "Ab", namespace: null },
        ],
        [
            "a tag namespace",
            (name) => `${name}|c`,
            { type: SelectorType.Tag, name: "c", namespace: "Ab" },
        ],
        [
            "a class name",
            (name) => `.${name}`,
            {
                type: SelectorType.Attribute,
                namespace: null,
                action: AttributeAction.Element,
                name: "class",
                value: "Ab",
                ignoreCase: IgnoreCaseMode.QuirksMode,
            },
        ],
        [
            "an id",
            (name) => `#${name}`,
            {
                type: SelectorType.Attribute,
                namespace: null,
                action: AttributeAction.Equals,
                name: "id",
                value: "Ab",
                ignoreCase: IgnoreCaseMode.QuirksMode,
            },
        ],
        [
            "an attribute name",
            (name) => `[${name}]`,
            {
                type: SelectorType.Attribute,
                namespace: null,
                action: AttributeAction.Exists,
                name: "Ab",
                value: "",
                ignoreCase: IgnoreCaseMode.Unknown,
            },
        ],
        [
            "an attribute namespace",
            (name) => `[${name}|c]`,
            {
                type: SelectorType.Attribute,
                namespace: "Ab",
                action: AttributeAction.Exists,
                name: "c",
                value: "",
                ignoreCase: IgnoreCaseMode.Unknown,
            },
        ],
        [
            "a pseudo-class name",
            (name) => `:${name}`,
            { type: SelectorType.Pseudo, name: "ab", data: null },
        ],
        [
            "a pseudo-element name",
            (name) => `::${name}`,
            { type: SelectorType.PseudoElement, name: "ab", data: null },
        ],
        [
            "a pseudo-class argument",
            (name) => `:contains(${name})`,
            { type: SelectorType.Pseudo, name: "contains", data: "Ab" },
        ],
        [
            "a quoted pseudo-class argument",
            (name) => `:contains("${name}")`,
            { type: SelectorType.Pseudo, name: "contains", data: "Ab" },
        ],
        [
            "a pseudo-element argument",
            (name) => `::slotted(${name})`,
            { type: SelectorType.PseudoElement, name: "slotted", data: "Ab" },
        ],
    ];

    it.each(
        readers.flatMap(([description, wrap, expected]) =>
            newlines.map(
                ([newline, chars]): [string, string, string, Selector] => [
                    newline,
                    description,
                    wrap(String.raw`\41${chars}b`),
                    expected,
                ],
            ),
        ),
    )(
        "should consume a %s after a hex escape in %s",
        (_newline, _description, selector, expected) => {
            expect(parse(selector)).toStrictEqual([[expected]]);
        },
    );

    // Only a CRLF pair is consumed together; any other second whitespace stays.
    it.each([
        ["two CRLFs", "\r\n\r\n"],
        ["two CRs", "\r\r"],
        ["two LFs", "\n\n"],
    ])(
        "should consume only one whitespace after a hex escape before %s",
        (_description, chars) => {
            expect(parse(String.raw`.\41${chars}b`)).toStrictEqual([
                [
                    {
                        type: SelectorType.Attribute,
                        namespace: null,
                        action: AttributeAction.Element,
                        name: "class",
                        value: "A",
                        ignoreCase: IgnoreCaseMode.QuirksMode,
                    },
                    { type: SelectorType.Descendant },
                    { type: SelectorType.Tag, name: "b", namespace: null },
                ],
            ]);
        },
    );

    it("should decode a hex escape at the end of input", () => {
        expect(parse(String.raw`.\41`)).toStrictEqual([
            [
                {
                    type: SelectorType.Attribute,
                    namespace: null,
                    action: AttributeAction.Element,
                    name: "class",
                    value: "A",
                    ignoreCase: IgnoreCaseMode.QuirksMode,
                },
            ],
        ]);
    });

    it("should not treat a backslash before a CRLF as an escape in a name", () => {
        expect(() => parse(".a\\\r\nb")).toThrow("Unmatched selector");
    });
});
