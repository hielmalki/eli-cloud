import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'screenshots'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: { ecmaVersion: 2022, globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
  {
    // The backend, the local MCP adapter and the database tooling were not linted
    // at all before.
    extends: [js.configs.recommended],
    files: ['backend/**/*.mjs', 'mcp/**/*.mjs', 'database/**/*.mjs'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: globals.node },
  },
  {
    // no-console forces new backend/mcp code through the logger instead of a bare
    // console.* call. database/tests/ and scripts/ are developer-run CLIs, not
    // part of the running application, so their own console output is unaffected.
    files: ['backend/**/*.mjs', 'mcp/**/*.mjs'],
    rules: { 'no-console': 'error' },
  },
  {
    // backend/logger.mjs is the one module allowed to call console.* directly —
    // that is its entire job. mcp/smoke.mjs is a manual, developer-run check.
    files: ['backend/logger.mjs', 'mcp/smoke.mjs'],
    rules: { 'no-console': 'off' },
  },
)
