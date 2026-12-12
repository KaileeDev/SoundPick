import expoConfig from 'eslint-config-expo/flat.js';

export default [
  { ignores: ['dist/**', '.expo/**', 'test-results/**', 'ios/**', 'android/**'] },
  ...expoConfig,
];
