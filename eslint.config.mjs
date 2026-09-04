// ESLint 9 usa flat config. O `.eslintrc.json` do plano virou este arquivo.
//
// FASE 01: o objetivo é PRODUZIR RELATÓRIO, não zerar erro. Correção em massa
// agora misturaria ruído com as mudanças reais das fases 02+.
import globals from 'globals';

export default [
  { ignores: ['dist/**', 'vendor/**', 'referencia/**', 'node_modules/**'] },
  {
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      // `app.js` é script clássico, não módulo: as ~179 funções precisam ficar
      // no escopo global porque o markup as chama por `onclick` inline.
      sourceType: 'script',
      globals: {
        ...globals.browser,
        pdfjsLib: 'readonly',
        html2canvas: 'readonly',
        pdfjsWorker: 'writable',
      },
    },
    rules: {
      // A regra que motivou o lint nesta fase: pega o `const db` dentro de
      // `recalcSaldoICMS` que sombreia o `db` global (original linha 640).
      'no-shadow': 'error',
      'no-undef': 'error',
      'no-unused-vars': ['warn', { args: 'none' }],
      'no-redeclare': 'error',
      'no-empty': ['warn', { allowEmptyCatch: true }],
      eqeqeq: 'off',
    },
  },
  {
    // Só o app.js enxerga os globais de src/security/*.js. Declará-los para os
    // próprios arquivos que os definem produziria no-redeclare.
    files: ['src/app.js'],
    languageOptions: {
      globals: {
        // O build concatena src/security/*.js e src/app.js num único <script>,
        // então na entrega isto tudo é UM escopo. O ESLint lê arquivo por
        // arquivo e não sabe disso; sem esta lista, 88 no-undef de mentira
        // afogariam os erros que importam. Ordem de injeção em scripts/build.mjs.
        esc: 'readonly',
        escAttr: 'readonly',
        idValido: 'readonly',
        validarBackup: 'readonly',
        tamanhoAceitavel: 'readonly',
        LIMITE_BACKUP_BYTES: 'readonly',
        snapshotAntesDeRestaurar: 'readonly',
        desfazerRestauracao: 'readonly',
        temSnapshot: 'readonly',
        descartarSnapshot: 'readonly',
      },
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: globals.node },
    rules: { 'no-shadow': 'error', 'no-undef': 'error' },
  },
];
