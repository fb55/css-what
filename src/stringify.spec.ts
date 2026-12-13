import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tests } from "./__fixtures__/tests.js";
import { parse, stringify } from "./index.js";
import { type Selector, SelectorType } from "./types.js";

describe("Stringify & re-parse", () => {
    it.each(tests)("%s", (_selector, expected) => {
        expect(parse(stringify(expected))).toStrictEqual(expected);
    });

    describe("Collected Selectors (qwery, sizzle, nwmatcher)", () => {
        const out: Record<string, Selector[][]> = JSON.parse(
            readFileSync(`${__dirname}/__fixtures__/out.json`, "utf8"),
        );
        it.each(Object.entries(out))("%s", (_selector, expected) => {
            expect(parse(stringify(expected))).toStrictEqual(expected);
        });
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
});

describe("Stringify CSS spec compliance", () => {
    const escapeCases: [string, string, string][] = [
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
        ":nth-col(-1)",
        ":nth-last-col(1)",
        ":nth-last-col(-2n+3)",
    ])("preserves the numeric argument in %s", (selector) =>
        expect(stringify(parse(selector))).toBe(selector),
    );

    it("preserves numeric arguments for uppercase An+B pseudo names", () => {
        const ast: Selector[][] = [
            [{ type: SelectorType.Pseudo, name: "NTH-COL", data: "2n+1" }],
        ];
        expect(stringify(ast)).toBe(":NTH-COL(2n+1)");
    });
});

describe("Stringify quoted attribute values", () => {
    it.each([
        '[data-id="123"]',
        '[tabindex="-1"]',
        '[data-sign="-"]',
        '[id="0"]',
        '[data-num^="1" i]',
        '[data-neg$="-2" s]',
    ])("does not apply identifier digit/hyphen escaping to %s", (selector) => {
        const parsed = parse(selector);
        expect(stringify(parsed)).toBe(selector);
        expect(parse(stringify(parsed))).toStrictEqual(parsed);
    });

    it("still escapes quotes, backslashes, and control characters in digit-leading attribute values", () => {
        const parsed = parse(String.raw`[data-val="1\"2\\3\1 \a \7f "]`);
        expect(stringify(parsed)).toBe(
            String.raw`[data-val="1\"2\\3\1 \a \7f "]`,
        );
        expect(parse(stringify(parsed))).toStrictEqual(parsed);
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
    ];
    it.each(selectors)("%s", (selector) => {
        const original = parse(selector);
        const roundTripped = parse(stringify(original));
        expect(roundTripped).toStrictEqual(original);
    });
});
