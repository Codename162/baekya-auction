import { defineConfig } from 'vite';

// Use React's automatic JSX runtime across every screen. This prevents
// runtime ReferenceError: React is not defined in components that only
// import named hooks (or no React bindings at all).
// Feature screens remain lazy-loaded from src/main.jsx.
export default defineConfig({
  esbuild: {
    jsx: 'automatic',
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;

          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/scheduler/')
          ) {
            return 'react-vendor';
          }

          if (id.includes('/node_modules/lucide-react/')) {
            return 'icons-vendor';
          }

          return undefined;
        },
      },
    },
  },
});
