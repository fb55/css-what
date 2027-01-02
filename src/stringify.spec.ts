import { describe, expect, it } from "vitest";

import out from "./__fixtures__/out.json" with { type: "json" };
import { tests } from "./__fixtures__/tests.js";
import { parse, stringify } from "./index.js";
import {
    AttributeAction,
    type AttributeSelector,
    type PseudoSelector,
    type Selector,
    SelectorType,
} from "./types.js";

describe("Stringify & re-parse", () => {
    it.each(tests)("%s", (_selector, expected) => {
        expect(parse(stringify(expected))).toStrictEqual(expected);
    });

    describe("Collected Selectors (qwery, sizzle, nwmatcher)", () => {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The saved selectors hold known tokens.
        it.each(Object.entries(out as Record<string, Selector[][]>))(
            "%s",
            (_selector, expected) => {
                expect(parse(stringify(expected))).toStrictEqual(expected);
            },
        );
    });
});

describe("Stringify", () => {
    it("should stringify deeply nested pseudo-selectors", () => {
        const depth = 100_000;
        let selector: Selector[][] = [
            [{ type: SelectorType.Tag, name: "a", namespace: null }],
        ];

        for (let level = 0; level < depth; level++) {
            selector = [
                [{ type: SelectorType.Pseudo, name: "is", data: selector }],
            ];
        }

        expect(stringify(selector)).toBe(
            `${":is(".repeat(depth)}a${")".repeat(depth)}`,
        );
    });

    it("should reject an unknown attribute action", () => {
        const selector: AttributeSelector = {
            type: SelectorType.Attribute,
            name: "a",
            action: AttributeAction.Equals,
            value: "b",
            namespace: null,
            ignoreCase: null,
        };

        expect(() =>
            // @ts-expect-error -- The test passes an action that does not exist.
            // oxlint-disable-next-line typescript/no-unsafe-enum-assignment -- The action is invalid on purpose.
            stringify([[{ ...selector, action: "unknown" }]]),
        ).toThrow("Shouldn't be here");
    });
});

describe("Stringify CSS spec compliance", () => {
    const escapeCases: [string, string, string][] = [
        ["card.title", String.raw`card\.title`, "dot inside name"],
        ["1card", String.raw`\31 card`, "digit before letters"],
        ["1foo", String.raw`\31 foo`, "leading digit"],
        ["-1foo", String.raw`-\31 foo`, "leading hyphen+digit"],
        ["-", String.raw`\2d `, "lone hyphen"],
        ["a\u{1}b", String.raw`a\1 b`, "control character"],
        ["a\u{7F}b", String.raw`a\7f b`, "DEL character"],
        ["a\u{0}b", String.raw`a\fffd b`, "null → FFFD"],
        ["a'b", String.raw`a\'b`, "single quote"],
        ["a=b", String.raw`a\=b`, "equals sign"],
        ["a&b", String.raw`a\&b`, "ampersand"],
        ["a{b}c", String.raw`a\{b\}c`, "braces"],
        ["a?b", String.raw`a\?b`, "question mark"],
        ["a@b", String.raw`a\@b`, "at sign"],
        ["a`b", String.raw`a\`b`, "backtick"],
    ];

    it.each(escapeCases)("%s → %s (%s)", (name, expected) => {
        const ast = [
            [{ type: SelectorType.Tag as const, name, namespace: null }],
        ];

        expect(stringify(ast)).toBe(expected);
    });

    it.each(["--foo", "-foo"])("should not escape %s", (name) => {
        const ast = [
            [{ type: SelectorType.Tag as const, name, namespace: null }],
        ];

        expect(stringify(ast)).toBe(name);
    });
});

describe("Stringify pseudo-class arguments", () => {
    it.each([
        ":nth-child(1)",
        ":nth-child(-1)",
        ":nth-col(2n+1)",
        ":nth-last-col(-2n+1)",
        ":heading(1, 3)",
    ])("preserves the numeric argument in %s", (selector) =>
        expect(stringify(parse(selector))).toBe(selector),
    );

    it.each([":eq(1)", ":eq(-1)", ":nth(1)", ":lt(1)", ":gt(1)"])(
        "preserves the jQuery positional index in %s",
        (selector) => expect(stringify(parse(selector))).toBe(selector),
    );

    it.each([
        ":contains(1)",
        ":contains(-1foo)",
        ":contains(-)",
        ":icontains(2n)",
    ])("preserves the text argument in %s", (selector) =>
        expect(stringify(parse(selector))).toBe(selector),
    );

    it.each([
        ":nth-child(2 of :not(.a))",
        ':nth-child(1 of [title="b"])',
        ':lang("en", fr)',
        "::slotted(span:not(.a))",
        String.raw`:lang(en\(\))`,
        String.raw`:lang(en\"us\")`,
        String.raw`::part(foo\(bar\))`,
        String.raw`:nth-child(2 of .a\(b\))`,
        String.raw`:nth-child(2 of .a\:b)`,
    ])("preserves escaped and plain characters in %s", (selector) =>
        expect(stringify(parse(selector))).toBe(selector),
    );

    it.each([
        String.raw`:foo(\()`,
        String.raw`:foo(\)\()`,
        String.raw`:foo(a\"b)`,
        String.raw`:foo(\"\(\"\))`,
        String.raw`:foo(it's \(a\))`,
        String.raw`:contains(a \(b\))`,
    ])("escapes parentheses and quotes in the data of %s", (selector) => {
        // A copy has no source.
        const copy = structuredClone(parse(selector));
        expect(stringify(copy)).toBe(selector);
    });

    it.each([":lang(en)", "::part(en)"])(
        "uses changed data instead of the source in %s",
        (selector) => {
            const ast = parse(selector);
            (ast[0][0] as PseudoSelector).data = "a(b";
            expect(stringify(ast)).toBe(
                selector.replace("en", String.raw`a\(b`),
            );
        },
    );

    it("does not use the quotes of a renamed pseudo-class", () => {
        const ast = parse(':contains("2n+1")');
        (ast[0][0] as PseudoSelector).name = "nth-child";
        expect(stringify(ast)).toBe(":nth-child(2n+1)");
    });
});

describe("Stringify quoted attribute values", () => {
    it.each(['[data-id="123"]', '[tabindex="-1"]', '[data-sign="-"]'])(
        "does not apply identifier digit/hyphen escaping to %s",
        (selector) => expect(stringify(parse(selector))).toBe(selector),
    );

    it("still escapes quotes, backslashes, and control characters in digit-leading attribute values", () => {
        const selector = String.raw`[data-val="1\"2\\3\1 \a \7f "]`;

        expect(stringify(parse(selector))).toBe(selector);
    });
});

describe("Stringify round-trips special characters in identifiers", () => {
    const selectors = [
        String.raw`.x\&y`,
        String.raw`[data-foo\=bar]`,
        String.raw`.a\{b\}c`,
        String.raw`.w-1\/2`,
        String.raw`#a\?b`,
        String.raw`.a\@b`,
        String.raw`[a\80 b]`,
        String.raw`.a\af b`,
    ];

    it.each(selectors)("%s", (selector) => {
        const original = parse(selector);
        const roundTripped = parse(stringify(original));

        expect(roundTripped).toStrictEqual(original);
    });
});
