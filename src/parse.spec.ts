import { describe, expect, it } from "vitest";

import out from "./__fixtures__/out.json" with { type: "json" };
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

// oxlint-disable-next-line max-lines-per-function -- The suite holds all tests of the parser.
describe("Parse", () => {
    it.each(tests)("%s", (selector, expected) => {
        expect(parse(selector)).toStrictEqual(expected);
    });

    describe("Collected selectors (qwery, sizzle, nwmatcher)", () => {
        it.each(Object.entries(out))("%s", (selector, expected) => {
            expect(parse(selector)).toStrictEqual(expected);
        });
    });

    it("should accept comments between a prefix and its `|`", () => {
        expect(parse("*/**/|a")).toStrictEqual(parse("*|a"));
        expect(parse("svg/**//**/|a")).toStrictEqual(parse("svg|a"));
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
        expect(parse(String.raw`\@media`)).toStrictEqual([
            [{ name: "@media", namespace: null, type: "tag" }],
        ]);
    });

    it("should not continue a compound with an opening parenthesis", () => {
        expect(() => parse("div(x")).toThrow("Unmatched selector: (x");
        expect(parse(String.raw`div\(x`)).toStrictEqual([
            [{ name: "div(x", namespace: null, type: "tag" }],
        ]);
    });

    it.each([
        "a/**/b",
        ".a/**/|b",
        "*a",
        "a|b|c",
        "#a]b",
        ".a/**/b",
        ".a*",
        "[a]b",
        ":hover/**/b",
        "::before/**/b",
        ":is(.a/**/b)",
    ])(
        "should reject a type selector after another simple selector — %s",
        (selector) => {
            expect(() => parse(selector)).toThrow(
                "Did not expect a type selector after another simple selector.",
            );
        },
    );

    it("should report an attribute selector that ends after its name", () => {
        expect(() => parse("[foo")).toThrow(
            "Attribute selector didn't terminate",
        );
    });

    it("should not start a name with an opening parenthesis", () => {
        expect(() => parse("ns|(x")).toThrow("Expected name, found |(x");
        expect(parse(String.raw`ns|\(x`)).toStrictEqual([
            [{ name: "(x", namespace: "ns", type: "tag" }],
        ]);
    });

    it("should report an open pseudo before trailing input", () => {
        expect(() => parse(":not(a!)")).toThrow(
            "Missing closing parenthesis in :not (:not(a!))",
        );
    });

    it("should ignore comments", () => {
        expect(parse("/* comment1 */ /**/ foo /*comment2*/")).toStrictEqual([
            [{ name: "foo", namespace: null, type: "tag" }],
        ]);

        expect(() => parse("/*/")).toThrow("Comment was not terminated");
    });

    it.each([
        ["a /* c */ b", "a b"],
        ["a > /* c */ b/* c */ c", "a > b c"],
    ])(
        "should parse comments as if they were not there — %s",
        (selector, same) => {
            expect(parse(selector)).toStrictEqual(parse(same));
        },
    );

    it("should support legacy pseudo-elements with single colon", () => {
        expect(parse(":before")).toStrictEqual([
            [{ name: "before", data: null, type: "pseudo-element" }],
        ]);
    });

    it("should parse deeply nested pseudo-selectors", () => {
        const depth = 100_000;
        let [[token]] = parse(`${":is(".repeat(depth)}a${")".repeat(depth)}`);
        let levels = 0;

        while (
            // oxlint-disable-next-line vitest/no-conditional-in-test -- Walks down the parsed levels.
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
        const depth = 100_000;
        const selector = `:not(${":has(".repeat(depth)}a`;

        expect(() => parse(selector)).toThrow(
            `Missing closing parenthesis in :has (${selector})`,
        );
    });
});

function attribute(value: string): Selector[][] {
    return [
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
}

describe("Escapes in quoted values", () => {
    it.each([
        ["CRLF", "\r\n"],
        ["CR", "\r"],
        ["FF", "\f"],
    ])("should drop an escaped %s", (_newline, chars) => {
        expect(parse(`[title="a\\${chars}b"]`)).toStrictEqual(attribute("ab"));
    });

    it("should drop an escaped LF but keep one after an escaped backslash", () => {
        expect(parse('[title="a\\\nb\\\\\nc"]')).toStrictEqual(
            attribute("ab\\\nc"),
        );
    });

    it("should drop an escaped LF in a quoted :contains() argument", () => {
        expect(parse(':contains("a\\\nb")')).toStrictEqual([
            [{ type: SelectorType.Pseudo, name: "contains", data: "ab" }],
        ]);
    });

    it("should keep a backslash at the end of a quoted :contains() argument", () => {
        expect(parse(String.raw`:contains("a\")`)).toStrictEqual([
            [{ type: SelectorType.Pseudo, name: "contains", data: "a\\" }],
        ]);
    });
});

describe("Hex escapes followed by a CRLF", () => {
    it("should consume the CRLF in a quoted attribute value", () => {
        expect(parse('[title="\\41\r\nb"]')).toStrictEqual(attribute("Ab"));
    });

    it.each([
        ["a digit", String.raw`\41`, "Ab"],
        ["an uppercase letter", String.raw`\4A`, "Jb"],
    ])(
        "should consume the CRLF after a class name escape ending in %s",
        (_end, hex, value) => {
            expect(parse(`.${hex}\r\nb`)).toStrictEqual([
                [
                    {
                        type: SelectorType.Attribute,
                        namespace: null,
                        action: AttributeAction.Element,
                        name: "class",
                        value,
                        ignoreCase: IgnoreCaseMode.QuirksMode,
                    },
                ],
            ]);
        },
    );
});

describe("Hex escapes followed by other whitespace", () => {
    it.each([
        ["a no-break space", "\u{A0}"],
        ["an ideographic space", "\u{3000}"],
    ])("should keep %s in a quoted attribute value", (_space, space) => {
        expect(parse(String.raw`[title="\4A${space}b"]`)).toStrictEqual(
            attribute(`J${space}b`),
        );
    });

    it("should not end a class name escape with a vertical tab", () => {
        expect(() => parse(".\\4A\v")).toThrow("Unmatched selector");
    });
});

describe("The selector of :nth-child(An+B of S)", () => {
    it.each([
        [
            String.raw`:nth-child(2n of .md\:flex)`,
            "nth-child",
            String.raw`2n of .md\:flex`,
        ],
        [
            String.raw`:nth-last-child(1 OF [title="a\"b"])`,
            "nth-last-child",
            String.raw`1 OF [title="a\"b"]`,
        ],
        [String.raw`:nth-child(2\6e)`, "nth-child", "2n"],
        [
            String.raw`:nth-child(2n \6f f .a\29 :is\28 .b)`,
            "nth-child",
            String.raw`2n of .a\29 :is\28 .b`,
        ],
        [
            String.raw`:nth-child(2n\ of .a\:b)`,
            "nth-child",
            String.raw`2n\ of .a\:b`,
        ],
        [
            String.raw`:nth-child(2n of.a\:b)`,
            "nth-child",
            String.raw`2n of .a\:b`,
        ],
        [
            String.raw`:nth-child(2\6e/* c */OF.a\:b)`,
            "nth-child",
            String.raw`2n OF .a\:b`,
        ],
        [":nth-child(2n of.a)", "nth-child", "2n of .a"],
        [String.raw`:nth-child(2n of\66)`, "nth-child", "2n off"],
        [String.raw`:lang(a\:b)`, "lang", "a:b"],
        [String.raw`:contains(1 of \(2\))`, "contains", "1 of (2)"],
    ])("should only keep escapes in a selector: %s", (selector, name, data) => {
        expect(parse(selector)).toStrictEqual([
            [{ type: SelectorType.Pseudo, name, data }],
        ]);
    });
});
