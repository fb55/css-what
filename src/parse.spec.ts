import { describe, expect, it } from "vitest";

import { tests } from "./__fixtures__/tests.js";
import { parse } from "./parse.js";
import {
    AttributeAction,
    IgnoreCaseMode,
    type Selector,
    SelectorType,
} from "./types.js";

const invalid = [
    ["<>", "Did not expect successive traversals."],
    [",a", "Empty sub-selector"],
    ["a,", "Empty sub-selector"],
    ["{x", "Empty sub-selector"],
    ["@media", "Empty sub-selector"],
    ["##foo", "Expected name, found ##foo"],
    ["ns|(x", "Expected name, found |(x"],
    ["div(x", "Unmatched selector: (x"],
    [
        ".sandbox }body{background:red}x",
        "Unmatched selector: }body{background:red}x",
    ],
    [
        ".a/**/|b",
        "Did not expect a type selector after another simple selector.",
    ],
    [".a*", "Did not expect a type selector after another simple selector."],
    [":a*", "Did not expect a type selector after another simple selector."],
    ["**", "Did not expect a type selector after another simple selector."],
    ["a/**/b", "Did not expect a type selector after another simple selector."],
    ["[foo", "Attribute selector didn't terminate"],
    ["[name=foo b]", "Attribute selector didn't terminate"],
    ["[name!foo]", "Expected `=`"],
    ["[name=']", "Attribute value didn't end"],
    [":foo(p()", "Parenthesis not matched"],
    [":has(", "Missing closing parenthesis in :has (:has()"],
    [":has(p", "Missing closing parenthesis in :has (:has(p)"],
    [':has("p")', "Pseudo-selector has cannot be quoted"],
    ["/*/", "Comment was not terminated"],
];

// oxlint-disable-next-line max-lines-per-function -- The suite holds all tests of the parser.
describe("Parse", () => {
    it.each(tests)("%s", (selector, expected) => {
        expect(parse(selector)).toStrictEqual(expected);
    });

    it("should accept comments between a prefix and its `|`", () => {
        expect(parse("*/**/|a")).toStrictEqual(parse("*|a"));
        expect(parse("svg/**//**/|a")).toStrictEqual(parse("svg|a"));
    });

    it.each(invalid)("should not parse %s", (selector, message) => {
        expect(() => parse(selector)).toThrow(message);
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
    });

    it.each([
        ["a /* c */ b", "a b"],
        ["a > /* c */ b/* c */ c", "a > b c"],
        [" ", ""],
        ["\f\ra", "a"],
        ["a\n", "a"],
        ["a\f", "a"],
        ["a\r", "a"],
        ["a +b", "a + b"],
        [":not( [ a = b i ] )", ":not([a=b i])"],
        ["a:HOVER", "a:hover"],
        ["a:before", "a::before"],
        ["#.a", String.raw`#\.a`],
        // Characters below U+00B0, such as a no-break space, are part of a name.
        [".a\u{80}\u{A0}b", String.raw`.a\80 \a0 b`],
    ])("should parse %j like %j", (selector, same) => {
        expect(parse(selector)).toStrictEqual(parse(same));
    });

    it("should name types and actions with these strings", () => {
        expect(Object.values(SelectorType).join(" ")).toBe(
            "attribute pseudo pseudo-element tag universal adjacent child descendant parent sibling column-combinator",
        );

        const [tokens] = parse("[a][a=b][a~=b][a^=b][a$=b][a*=b][a!=b][a|=b]");

        expect(tokens).toMatchObject(
            "exists equals element start end any not hyphen"
                .split(" ")
                .map((action) => ({ action })),
        );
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
