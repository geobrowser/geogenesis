import type { CodegenConfig } from '@graphql-codegen/cli';

const config: CodegenConfig = {
  // v2 staging testnet. The v1 endpoint (testnet-api.geobrowser.io) still
  // exists but is missing types added in the contracts v2 migration such as
  // SpaceVotingSetting — regenerating against it drops those fields.
  schema: 'https://testnet-api-v2.geobrowser.io/graphql',
  generates: {
    './core/gql/': {
      // Explainer documents get their own output below, so the app-wide documents map that every
      // route loads does not carry them.
      documents: ['./**/*.tsx', '!./core/pages/**'],
      preset: 'client',
      config: {
        // Preserve the runtime enum values and permissive custom-scalar shape
        // used by existing consumers while adopting the v6 operation-only output.
        enumType: 'native',
        defaultScalarType: 'any',
      },
    },
    './core/pages/geo/gql/': {
      documents: ['./core/pages/geo/documents.tsx'],
      preset: 'client',
      config: { enumType: 'native', defaultScalarType: 'any' },
    },
  },
};
export default config;
