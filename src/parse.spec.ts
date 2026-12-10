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

describe("Escapes in quoted attribute values", () => {
    /*
     * CSS Syntax 3 §4.3.5: a backslash followed by a newline is consumed and
     * adds nothing. Preprocessing (§3.3) turns CR, FF and CRLF into a newline.
     */
    const newlines = [
        ["LF", "\n"],
        ["CRLF", "\r\n"],
        ["CR", "\r"],
        ["FF", "\f"],
    ];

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

    const escapes = [
        ["an escaped backslash before a newline", "a\\\\\nb", "a\\\nb"],
        [
            "an escaped backslash before an escaped newline",
            "a\\\\\\\nb",
            String.raw`a\b`,
        ],
        ["an escaped double quote", String.raw`a\"b`, 'a"b'],
        ["a hex escape", String.raw`\41 b`, "Ab"],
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
