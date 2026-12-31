import { describe, expect, it } from "vitest";

import out from "./__fixtures__/out.json" with { type: "json" };
import { tests } from "./__fixtures__/tests.js";
import { parse } from "./index.js";
import { stringify } from "./stringify.js";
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
        [":is(ol, .[x, div, y], ul)", ":is(ol,ul)"],
        [':is(ol, :not(a, "x", b), ul)', ":is(ol,ul)"],
        [':is(ol,:foo(")"),ul)', ":is(ol,ul)"],
        [":where(ol,:foo('('),ul)", ":where(ol,ul)"],
        [":is(ol,:where(.x)div,ul)", ":is(ol,ul)"],
        [":is(:not(#)div,ul)", ":is(ul)"],
        [":where(:not(.)div,ul)", ":where(ul)"],
        [":not(:is(a, ??, b))", ":not(:is(a,b))"],
        [':is(??[x="),"], .keep)', ":is(.keep)"],
        [String.raw`:is(??\,x/*,)*/, b)`, ":is(b)"],
        [':where("a,b", c)', ":where(c)"],
        [':is(ol, :foo("a", ")"), ul)', ":is(ol,ul)"],
        [":is(ol, :foo(/*)*/), ul)", ":is(ol,ul)"],
        [":is(ol, :foo([)]), ul)", ":is(ol,ul)"],
        [":is(ol, url(a'b), ul)", ":is(ol,ul)"],
        [String.raw`:is(ol, u\72l(a'b), ul)`, ":is(ol,ul)"],
        [String.raw`:is(ol, \55 \r\00006C(a'b), ul)`, ":is(ol,ul)"],
        [String.raw`:is(ol, \66 url(a'), '), ul)`, ":is(ol,ul)"],
        [":is(ol, <!--url(a'b), ul)", ":is(ol,ul)"],
        [String.raw`:is(ol, ??, :foo\(, ul)`, String.raw`:is(ol,:foo\(,ul)`],
        [':is([title="A\\\nb"], ??, ul)', ':is([title="Ab"],ul)'],
        [':is([title="A\\42\nb"], ??, ul)', ':is([title="ABb"],ul)'],
    ])("keeps the surviving branches of %s", (input, expected) => {
        expect(() => parse(input)).toThrow();
        expect(parse(input, options)).toStrictEqual(parse(expected));
    });

    it("keeps nested lists in their places", () => {
        expect(
            parse(
                ":is(a:is(??, b):where(c, ??), :not(d, :is(e, #))) :is(f, ??)",
                options,
            ),
        ).toStrictEqual(parse(":is(a:is(b):where(c), :not(d, :is(e))) :is(f)"));
    });

    it("drops a selector if the strict parser reads a nested list as text", () => {
        const input = ':is(ol, :foo("("):is(ul):foo(")"))';
        expect(parse(input, options)).toStrictEqual(parse(":is(ol)"));
    });

    it.each([
        [String.raw`:is(a) :foo(/*):is(\0 _):foo(*/)`],
        [
            ":is(a) :foo(/*):is(\u{0}_):foo(*/)",
            ":is(a) :foo(/*):is(\u{FFFD}_):foo(*/)",
        ],
    ])(
        "does not take a name in %j for a nested list",
        (input, expected = input) => {
            expect(parse(input, options)).toStrictEqual(parse(expected));
        },
    );

    it("handles deeply nested lists", () => {
        const depth = 20_000;
        let selectors = parse(
            `${":is(??,".repeat(depth)}a${")".repeat(depth)}`,
            options,
        );
        for (let level = 0; level < depth; level++) {
            const [[token]] = selectors;
            if (token.type !== SelectorType.Pseudo) break;
            selectors = token.data as Selector[][];
        }
        expect(selectors).toStrictEqual(parse("a"));
    });

    it("preserves escaped names and balanced quoted values", () => {
        const input = String.raw`:where(.\[name,#\"id,:not([x="("]),:contains("a(b)"))`;
        expect(parse(input, options)).toStrictEqual(parse(input));
    });

    it.each([
        String.raw`:contains("A(\")B")`,
        `:contains("don't")`,
        `:contains("'tis")`,
        String.raw`:foo(don\'t)`,
        ':foo(/* " */)',
        ':foo("a(" ")")',
    ])("preserves raw arguments through a round trip for %s", (pseudo) => {
        const input = `:is(ol,${pseudo},ul)`;
        const parsed = parse(input, options);
        expect(parsed).toStrictEqual(parse(input));
        expect(parse(stringify(parsed), options)).toStrictEqual(parsed);
    });

    it("does not pair a leading apostrophe with an escaped one in another branch", () => {
        const input = String.raw`:is(ol,:contains("'tis"),.x\')`;
        const parsed = parse(input);
        expect(parse(stringify(parsed), options)).toStrictEqual(parsed);
    });

    it("keeps the strict error outside a forgiving list", () => {
        const input = ':not(a, "x", b)';
        for (const parseOptions of [undefined, options]) {
            expect(() => parse(input, parseOptions)).toThrow(
                `Missing closing parenthesis in :not (${input})`,
            );
        }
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

    it.each(["is", "where"])(
        "round-trips an empty :%s list with the same options",
        (name) => {
            const parsed = parse(`:${name}(??, #)`, options);
            expect(parsed).toStrictEqual([
                [{ type: SelectorType.Pseudo, name, data: [] }],
            ]);
            const serialized = stringify(parsed);
            expect(() => parse(serialized)).toThrow();
            expect(parse(serialized, options)).toStrictEqual(parsed);
        },
    );

    it.each([
        ":is(a)b",
        ":where(.title)div",
        "a, ??",
        ":has(??, a)",
        ":not(??, a)",
        ":is(a, ??",
        ":is(a, ??, [b)",
    ])("still rejects %s", (input) => {
        expect(() => parse(input, options)).toThrow();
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
