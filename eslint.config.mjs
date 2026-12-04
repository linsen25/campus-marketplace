import nextVitals from 'eslint-config-next/core-web-vitals'
import prettierConfig from 'eslint-config-prettier/flat'
import prettierPlugin from 'eslint-plugin-prettier'
import unusedImports from 'eslint-plugin-unused-imports'
import tsPlugin from '@typescript-eslint/eslint-plugin'

const rules = {
  "no-undef": "off",
  "@typescript-eslint/no-unused-vars": "off",
  "unused-imports/no-unused-imports": "error",
  "unused-imports/no-unused-vars": "error",
  "react/function-component-definition": [
    2,
    {
      "namedComponents": "function-declaration"
    }
  ],
  "@typescript-eslint/explicit-function-return-type": "off",
  "spaced-comment": [
    "error",
    "always",
    {
      "markers": [
        "/"
      ]
    }
  ],
  "prettier/prettier": [
    "error",
    {
      "endOfLine": "auto"
    }
  ],
  "no-param-reassign": [
    "error",
    {
      "props": true,
      "ignorePropertyModificationsFor": [
        "accu"
      ]
    }
  ],
  "@typescript-eslint/naming-convention": [
    "error",
    {
      "selector": "default",
      "format": [
        "camelCase"
      ],
      "leadingUnderscore": "allow",
      "trailingUnderscore": "allow"
    },
    {
      "selector": "import",
      "format": [
        "camelCase",
        "PascalCase"
      ]
    },
    {
      "selector": "variable",
      "format": [
        "camelCase",
        "PascalCase",
        "UPPER_CASE"
      ],
      "leadingUnderscore": "allow"
    },
    {
      "selector": "function",
      "format": [
        "camelCase",
        "PascalCase"
      ]
    },
    {
      "selector": "parameter",
      "format": [
        "camelCase",
        "PascalCase"
      ],
      "leadingUnderscore": "allow"
    },
    {
      "selector": "property",
      "format": [
        "camelCase",
        "PascalCase",
        "UPPER_CASE",
        "snake_case"
      ],
      "leadingUnderscore": "allowSingleOrDouble"
    },
    {
      "selector": "property",
      "modifiers": [
        "requiresQuotes"
      ],
      "format": null
    },
    {
      "selector": "typeLike",
      "format": [
        "PascalCase"
      ]
    }
  ]
}
const baseRules = Object.fromEntries(Object.entries(rules).filter(([name]) => !name.startsWith('@typescript-eslint/')))
const tsRules = Object.fromEntries(Object.entries(rules).filter(([name]) => name.startsWith('@typescript-eslint/')))
export default [
  ...nextVitals,
  prettierConfig,
  { ignores: ['.next/**', '.next-v1-uu-dev/**', 'tests/artifacts/**', '.uu-backups/**', 'public/sw.js', 'public/workbox-*.js', "**/screens.js", "components/ui/GradientWaves.jsx", "components/ui/DepthText.jsx", "components/ui/TextType.jsx", "components/ui/DriftWall.jsx", "components/ui/Lanyard.jsx", "components/ui/GooeyNav.jsx", "components/ui/MaskedHeading.jsx", "components/ui/TearTicket.jsx"] },
  {
    files: ['**/*.{js,jsx,cjs,mjs,ts,tsx}'],
    plugins: { prettier: prettierPlugin, 'unused-imports': unusedImports, react: nextVitals.find((entry) => entry.plugins?.react).plugins.react },
    languageOptions: { globals: { React: 'readonly', JSX: 'readonly' } },
    rules: baseRules,
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { '@typescript-eslint': tsPlugin },
    languageOptions: { parserOptions: { project: './tsconfig.json' } },
    rules: tsRules,
  },
]
