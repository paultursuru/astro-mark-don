import { defineConfig } from 'astro/config';
import markDon from '../../index.mjs';

export default defineConfig({
  site: 'https://example.com',
  devToolbar: { enabled: false },
  integrations: [
    markDon({
      timestamp: false,
      llmsTxt: {
        title: 'Fixture',
        description: 'A small site built by the integration tests.',
      },
    }),
  ],
});
