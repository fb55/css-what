// oxlint-disable-next-line import/no-nodejs-modules -- Oxlint reads this file in Node.js.
import { builtinModules } from "node:module";

import { defineConfig } from "oxlint";

import manifest from "./package.json" with { type: "json" };

const dependencyGroups: {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
} = manifest;
const publishedImports = [
    "**",
    "!./**",
    "!../**",
    ...[
        manifest.name,
        ...Object.keys({
            ...dependencyGroups.dependencies,
            ...dependencyGroups.optionalDependencies,
            ...dependencyGroups.peerDependencies,
        }),
    ].map((name) => `!${name}{,/**}`),
];
const toolingImports = [
    ...publishedImports,
    "!node:*{,/**}",
    ...[
        ...builtinModules,
        ...Object.keys(dependencyGroups.devDependencies ?? {}),
    ].map((name) => `!${name}{,/**}`),
];

/**
 * Rules turned off (each group says why they do not fit this code).
 *
 * @param rules The names of the rules.
 * @returns The rules, each turned off.
 */
function off(...rules: readonly string[]): Record<string, "off"> {
    return Object.fromEntries(rules.map((rule) => [rule, "off"]));
}

// oxlint-disable-next-line import/no-default-export -- Oxlint reads the default export.
export default defineConfig({
    plugins: [
        "eslint",
        "typescript",
        "unicorn",
        "oxc",
        "import",
        "jsdoc",
        "node",
        "promise",
        "vitest",
    ],
    // Enable these categories broadly and opt in to restriction rules individually.
    categories: {
        correctness: "error",
        suspicious: "error",
        pedantic: "error",
        perf: "error",
        style: "error",
    },
    options: { typeAware: true, reportUnusedDisableDirectives: "error" },
    rules: {
        "no-restricted-imports": [
            "error",
            {
                patterns: [
                    {
                        group: toolingImports,
                        message:
                            "Declare tooling dependencies in package.json before importing them.",
                    },
                ],
            },
        ],
        "one-var": ["error", "never"],
        "func-style": ["error", "declaration", { allowTypeAnnotation: true }],
        // Contradicts func-style, which asks for declarations. In a module, one in a block is scoped to that block.
        "no-inner-declarations": [
            "error",
            "functions",
            { blockScopedFunctions: "allow" },
        ],
        yoda: ["error", "never"],
        curly: ["error", "multi-line"],
        "no-unused-vars": [
            "error",
            { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
        ],
        "no-labels": "error",
        // With isolatedDeclarations, exported constants declare their types.
        "typescript/consistent-generic-constructors": [
            "error",
            "type-annotation",
        ],
        "typescript/consistent-type-imports": [
            "error",
            { fixStyle: "inline-type-imports" },
        ],
        "typescript/explicit-member-accessibility": [
            "error",
            { accessibility: "no-public" },
        ],
        "typescript/no-confusing-void-expression": [
            "error",
            { ignoreArrowShorthand: true },
        ],
        "typescript/no-unnecessary-condition": "error",
        "vitest/consistent-test-filename": [
            "error",
            { pattern: String.raw`\.spec\.ts$` },
        ],
        "vitest/consistent-test-it": ["error", { fn: "it" }],
        "vitest/prefer-lowercase-title": ["error", { ignore: ["describe"] }],
        // The Web Platform Tests assert through their own helper.
        "vitest/expect-expect": [
            "error",
            {
                assertFunctionNames: ["expect", "test_valid_selector"],
            },
        ],

        "jsdoc/require-hyphen-before-param-description": ["error", "never"],

        // Opt in to individual restriction rules.
        "class-methods-use-this": "error",
        complexity: "error",
        "import/no-default-export": "error",
        "import/no-relative-parent-imports": "error",
        "no-bitwise": "error",
        "no-param-reassign": "error",
        // Helpers are declared below the functions that call them.
        "no-use-before-define": ["error", { functions: false }],
        "oxc/no-const-enum": "error",
        "typescript/non-nullable-type-assertion-style": "error",
        "typescript/promise-function-async": "error",
        "no-alert": "error",
        "no-console": "error",
        "no-div-regex": "error",
        "no-empty": "error",
        "no-empty-function": "error",
        "no-implicit-globals": "error",
        "no-proto": "error",
        "no-regex-spaces": "error",
        "no-restricted-globals": "error",
        "no-restricted-properties": "error",
        "no-sequences": "error",
        "no-var": "error",
        "no-void": "error",
        "unicode-bom": "error",
        "import/extensions": "error",
        "import/no-amd": "error",
        "import/no-commonjs": "error",
        "import/no-cycle": "error",
        "import/no-dynamic-require": "error",
        "import/no-webpack-loader-syntax": "error",
        "import/unambiguous": "error",
        "jsdoc/check-access": "error",
        "jsdoc/empty-tags": "error",
        "node/handle-callback-err": "error",
        "node/no-new-require": "error",
        "node/no-path-concat": "error",
        "node/no-process-env": "error",
        "oxc/bad-bitwise-operator": "error",
        "oxc/no-barrel-file": "error",
        "promise/catch-or-return": "error",
        "promise/spec-only": "error",
        "typescript/explicit-module-boundary-types": "error",
        "typescript/no-dynamic-delete": "error",
        "typescript/no-empty-object-type": "error",
        "typescript/no-explicit-any": "error",
        "typescript/no-import-type-side-effects": "error",
        "typescript/no-invalid-void-type": "error",
        "typescript/no-namespace": "error",
        "typescript/no-non-null-assertion": "error",
        "typescript/no-require-imports": "error",
        "typescript/no-restricted-types": "error",
        "typescript/no-var-requires": "error",
        "typescript/prefer-literal-enum-member": "error",
        "typescript/use-unknown-in-catch-callback-variable": "error",
        "unicorn/import-style": "error",
        "unicorn/no-abusive-eslint-disable": "error",
        "unicorn/no-anonymous-default-export": "error",
        "unicorn/no-array-for-each": "error",
        "unicorn/no-array-reduce": ["error", { allowSimpleOperations: true }],
        "unicorn/no-document-cookie": "error",
        "unicorn/no-length-as-slice-end": "error",
        "unicorn/no-magic-array-flat-depth": "error",
        "unicorn/no-process-exit": "error",
        "unicorn/no-useless-iterator-to-array": "error",
        "unicorn/prefer-modern-math-apis": "error",
        "unicorn/prefer-module": "error",
        "unicorn/prefer-node-protocol": "error",
        "unicorn/prefer-number-properties": "error",
        // Not default-case: switch-exhaustiveness-check finds missing cases only in a switch without a default (4).
        // Not typescript/explicit-function-return-type: `isolatedDeclarations` asks for the types of exports, and TypeScript infers the rest (7).
        // Not no-undefined: missing Map entries, unmatched groups of regular expressions and characters `escapeName` keeps are `undefined` (6).
        // Not no-plusplus, oxc/no-async-await, oxc/no-optional-chaining, oxc/no-rest-spread-properties: they forbid syntax ES2022 has (9, 0, 2, 13).
        // Not vitest/require-test-timeout: the default timeout fits every test (45).
        "no-eq-null": "error",

        // Nursery rules: their checks may still change.
        "import/export": "error",
        "import/named": "error",
        "no-undef": "error",
        "no-unreachable-loop": "error",
        "no-useless-assignment": "error",
        "promise/no-return-in-finally": "error",
        "typescript/prefer-optional-chain": "error",

        "import/consistent-type-specifier-style": [
            "error",
            "prefer-top-level-if-only-type-imports",
        ],
        "vitest/prefer-expect-assertions": [
            "error",
            { onlyFunctionsWithAsyncKeyword: true },
        ],
        "max-statements": "error",
        // Files over 500 lines need a strong reason.
        "max-lines": [
            "error",
            { max: 500, skipBlankLines: true, skipComments: true },
        ],
        // Tokens use `null` for an absent namespace, argument or case flag (8 in the source, 82 in tests).
        ...off("unicorn/no-null"),
        // `c` is a character or its code.
        "id-length": ["error", { exceptions: ["c"] }],
        "no-continue": "error",
        "init-declarations": "error",
        ...off(
            // Contradicts unicorn/prefer-ternary (24 in the source, 1 in tests).
            "no-ternary",
            // Contradicts oxfmt, which writes hex digits in lowercase (8).
            "unicorn/number-literal-case",
        ),
        // Contradicts typescript/promise-function-async, which asks for `async` on a function that returns a promise.
        "require-await": "off",
        "typescript/require-await": "error",
        // With `u` or `v`, some expressions would match other text: the parser reads one UTF-16 code unit at a time (3).
        ...off("require-unicode-regexp"),
        ...off(
            // Oxfmt sorts imports (5).
            "sort-imports",
            // The public API is named exports, declared where they are defined (21 and 16).
            "import/no-named-export",
            "import/group-exports",
            // Contradicts import/no-default-export (2).
            "import/prefer-default-export",
        ),
        ...off(
            // TypeScript has the types, and JSDoc copies of them would go stale (4 and 4).
            "jsdoc/require-param-type",
            "jsdoc/require-returns-type",
            // Would change the published signatures, and tokens are mutable objects (7 in the source, 5 in tests).
            "typescript/prefer-readonly-parameter-types",
        ),
        ...off(
            // Contradicts vitest/prefer-importing-vitest-globals (3).
            "vitest/no-importing-vitest-globals",
            // Contradicts vitest/require-hook (0).
            "vitest/no-hooks",
            // Contradict vitest/prefer-strict-boolean-matchers (0).
            "vitest/prefer-to-be-truthy",
            "vitest/prefer-to-be-falsy",
        ),
    },
    overrides: [
        {
            // The published parser also runs in browsers, and `require()` cannot load a module with top-level await.
            files: ["src/**/*.ts"],
            excludeFiles: ["**/*.spec.ts", "src/__fixtures__/**"],
            rules: {
                "node/no-top-level-await": "error",
                "no-restricted-imports": [
                    "error",
                    {
                        patterns: [
                            {
                                group: publishedImports,
                                message:
                                    "Published source may import only its own files and its runtime dependencies.",
                            },
                        ],
                    },
                ],
            },
        },
        {
            files: ["src/parse.ts", "src/stringify.ts"],
            rules: off(
                // Each module declares its exports among its helpers, in reading order (5).
                "import/exports-last",
                // The last item is read after a check that the array is not empty; `at(-1)` would add `undefined` to its type (4).
                "unicorn/prefer-at",
                // They step through text one UTF-16 code unit at a time; `codePointAt` would add `undefined` to its type (36).
                "unicorn/prefer-code-point",
                // Character codes and offsets are numeric literals (51).
                "no-magic-numbers",
            ),
        },
        {
            files: ["src/parse.ts"],
            rules: off(
                // `parseSelector` moves its `selectorIndex` parameter through the text (18).
                "no-param-reassign",
                // The parser compares character codes with the members of `CharCode` (47).
                "typescript/no-unsafe-enum-comparison",
                // Tokens list their `type` first, and `JSON.stringify` shows the key order that the parser gives them (8).
                "sort-keys",
            ),
        },
        {
            files: ["src/stringify.ts"],
            rules: off(
                // Chained conditionals pick one of three values, and oxfmt writes them without the parentheses unicorn/no-nested-ternary asks for (3).
                "no-nested-ternary",
                "unicorn/no-nested-ternary",
            ),
        },
        {
            files: ["**/*.spec.ts", "src/__fixtures__/**"],
            // The tests run in Node.js.
            env: { node: true },
            rules: off(
                // Most expected tokens list their `type` first (97).
                "sort-keys",
                // Statement counts of test suites say little (5).
                "max-statements",
            ),
        },
        {
            files: ["*.config.ts"],
            rules: off(
                // Rules and options are grouped by topic, not sorted.
                "sort-keys",
            ),
        },
    ],
});
