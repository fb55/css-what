import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tests } from "./__fixtures__/tests.js";
import { parse } from "./parse.js";
import { SelectorType } from "./types.js";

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

describe("Forgiving selector lists", () => {
    const options = { forgiving: true };

    it.each([
        [":is(ol, ul, ??$#$@#)", ":is(ol, ul)"],
        [":where(??, .keep, #)", ":where(.keep)"],
        [":is(,a,,b,)", ":is(a,b)"],
        [":is(.bad > + div, .keep)", ":is(.keep)"],
        [":where(:not(a, ??, b), c).tail", ":where(c).tail"],
        [":is(ol,:where(.x)div,ul)", ":is(ol,ul)"],
        [":is(:not(#)div,ul)", ":is(ul)"],
        [":where(:not(.)div,ul)", ":where(ul)"],
        [":not(:is(a, ??, b))", ":not(:is(a,b))"],
        [':is(??[x="),"], .keep)', ":is(.keep)"],
        [String.raw`:is(??\,x/*,)*/, b)`, ":is(b)"],
        [':where("a,b", c)', ":where(c)"],
    ])("keeps the surviving branches of %s", (input, expected) => {
        expect(() => parse(input)).toThrow();
        expect(parse(input, options)).toStrictEqual(parse(expected));
    });

    it("still accepts parse as an array callback", () => {
        // eslint-disable-next-line unicorn/no-array-callback-reference -- Exercise the public callback signature.
        expect(["a", "b"].map(parse)).toStrictEqual([parse("a"), parse("b")]);
    });

    it("keeps a delimiter after a missing name", () => {
        const input = ":is(#,a,.,b)";
        expect(parse(input)).toStrictEqual(parse(String.raw`:is(#\,a,.\,b)`));
        expect(parse(input, options)).toStrictEqual(parse(":is(a,b)"));
    });

    it("leaves no alternatives when all branches fail", () => {
        expect(parse(":is(??, #)", options)).toStrictEqual([
            [{ type: SelectorType.Pseudo, name: "is", data: [] }],
        ]);
    });

    it.each([
        ":is(a)b",
        ":where(.title)div",
        "a, ??",
        ":has(??, a)",
        ":not(??, a)",
        ":is(a, ??",
    ])("still rejects %s", (input) => {
        expect(() => parse(input, options)).toThrow();
    });
});
