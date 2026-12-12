import { fixupPluginRules } from '@eslint/compat';
import jsConfig from '@notmike101/eslint-config-js';
import jsdocConfig from '@notmike101/eslint-config-jsdoc';
import importPlugin from 'eslint-plugin-import';
import globals from 'globals';

/**
 * Normalize a flat-config export (array or single object) to an array.
 *
 * @param {unknown} config - config package default export
 * @returns {object[]} config entries
 */
function asArray(config) {
    return Array.isArray(config) ? config : [config];
}

/**
 * Wrap eslint-plugin-import with `@eslint/compat`'s fixups so its rules
 * work under ESLint 10, where the SourceCode token helpers the plugin calls
 * were removed and violation reporting crashes without the fixups.
 *
 * @param {object[]} configs - flat-config entries to post-process
 * @returns {object[]} entries with the import plugin fixed up
 */
function fixupImportPlugin(configs) {
    return configs.map((entry) => {
        if (entry.plugins && entry.plugins.import) {
            return {
                ...entry,
                plugins: { ...entry.plugins, import: fixupPluginRules(importPlugin) },
            };
        }

        return entry;
    });
}

export default [
    /* Build output: minified bundles are not lint targets. */
    { ignores: ['dist/'] },
    ...fixupImportPlugin([
        ...asArray(jsConfig),
        ...asArray(jsdocConfig),
    ]),
    {
        files: ['tools/**/*.mjs', 'test/**/*.js'],
        languageOptions: {
            globals: { ...globals.node },
        },
        rules: {
            /* Node scripts: console output is the interface, not a lint target. */
            'no-console': 'off',
            /* Node scripts: sequential awaits are deliberate (API rate limits, ordered startup). */
            'no-await-in-loop': 'off',
        },
    },
    {
        files: ['src/**/*.js'],
        languageOptions: {
            globals: { ...globals.browser, Worker: 'readonly', OffscreenCanvas: 'readonly' },
        },
    },

    {
        /* Build config: `vite` resolves through package exports the import
           plugin's resolver does not model. */
        ignores: ['vite.config.js'],
    },
];
