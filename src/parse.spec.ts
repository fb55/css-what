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

    it("should report an attribute selector that ends after its name", () => {
        expect(() => parse("[foo")).toThrow(
            "Attribute selector didn't terminate",
        );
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

    it.each([
        ["a /* c */ b", "a b"],
        ["a > /* c */ b/* c */ c", "a > b c"],
    ])(
        "should parse comments as if they were not there — %s",
        (selector, same) => {
            expect(parse(selector)).toStrictEqual(parse(same));
        },
    );

    it("should reject a second type selector in one compound", () => {
        // The comment separates the two names, so this is two type selectors.
        expect(() => parse("a/**/b")).toThrow(
            "Did not expect a second type selector",
        );
        expect(() => parse("a/* c */b")).toThrow(
            "Did not expect a second type selector",
        );
        expect(() => parse(":is(a/**/b)")).toThrow(
            "Did not expect a second type selector",
        );

        // A universal selector is a type selector too.
        expect(() => parse("a/**/*")).toThrow(
            "Did not expect a second type selector",
        );
        expect(() => parse("*/**/*")).toThrow(
            "Did not expect a second type selector",
        );
        expect(() => parse(":is(a/**/*)")).toThrow(
            "Did not expect a second type selector",
        );

        // A comment where the compound can continue is still fine.
        expect(parse("a/**/.x")).toStrictEqual(parse("a.x"));
        expect(parse("a /**/b")).toStrictEqual(parse("a b"));
        expect(parse("a/*x*/>b")).toStrictEqual(parse("a > b"));

        // A comment does not separate a namespace prefix from its `|`.
        expect(parse("svg/**/|a")).toStrictEqual(parse("svg|a"));
        expect(parse("*/**/|a")).toStrictEqual(parse("*|a"));
        expect(parse("svg/**/|*")).toStrictEqual(parse("svg|*"));

        // A qualified type selector is complete, so a second `|` is a new type.
        expect(() => parse("svg|a/**/|b")).toThrow(
            "Did not expect a second type selector",
        );
        expect(() => parse("a|b/**/|c")).toThrow(
            "Did not expect a second type selector",
        );
        expect(() => parse("svg|*/**/|b")).toThrow(
            "Did not expect a second type selector",
        );

        // A type selector has to come first in its compound.
        expect(() => parse(".x/**/a")).toThrow(
            "Did not expect a type selector after another selector",
        );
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
