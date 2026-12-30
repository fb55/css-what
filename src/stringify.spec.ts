import { describe, expect, it } from "vitest";

import { tests } from "./__fixtures__/tests.js";
import { parse, stringify } from "./index.js";
import {
    AttributeAction,
    type AttributeSelector,
    type Selector,
    SelectorType,
} from "./types.js";

describe("Stringify & re-parse", () => {
    it.each(tests)("%s", (_selector, expected) => {
        expect(parse(stringify(expected))).toStrictEqual(expected);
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
        ["-1foo", String.raw`-\31 foo`, "leading hyphen+digit"],
        ["--foo", "--foo", "two leading hyphens"],
        ["-", String.raw`\2d `, "lone hyphen"],
        ["a\u{1}b", String.raw`a\1 b`, "control character"],
        ["a\u{7F}b", String.raw`a\7f b`, "DEL character"],
        ["a\u{0}b", String.raw`a\fffd b`, "null → FFFD"],
        ["a'b", String.raw`a\'b`, "single quote"],
        ["a+b", String.raw`a\+b`, "plus sign"],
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
});

describe("Stringify pseudo-class arguments", () => {
    it.each([
        ":nth-child(1)",
        ":nth-col(2n+1)",
        ":nth-last-col(-2n+1)",
        ":heading(1, 3)",
    ])("preserves the numeric argument in %s", (selector) =>
        expect(stringify(parse(selector))).toBe(selector),
    );

    it.each([":eq(1)", ":nth(1)", ":lt(1)", ":gt(1)"])(
        "preserves the jQuery positional index in %s",
        (selector) => expect(stringify(parse(selector))).toBe(selector),
    );

    it.each([
        ":contains(1)",
        ":contains(-1foo)",
        ":contains(-)",
        ":icontains(2n)",
        ":contains( a ):contains()::foo()",
    ])("preserves the text argument in %s", (selector) =>
        expect(stringify(parse(selector))).toBe(selector),
    );
});

describe("Stringify quoted attribute values", () => {
    it.each([
        '[hreflang!="en"][title=""]',
        // Only a `class` or `id` that is matched like one becomes `.` or `#`.
        '[class~="internal"]',
        // Digits are escaped in names, not in quoted values.
        String.raw`[data-val="1\"2\\3\1 \a \7f "]`,
    ])("preserves %s", (selector) =>
        expect(stringify(parse(selector))).toBe(selector),
    );
});
