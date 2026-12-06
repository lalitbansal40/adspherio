import { createBrowserRouter, type RouteObject } from 'react-router';

import { App } from './App';

const routes: RouteObject[] = [{ path: '/', element: <App /> }];

// Dev-only tools. `import.meta.env.DEV` is false in production builds, so this code is removed.
if (import.meta.env.DEV) {
  routes.push({
    path: '/dev/upload',
    lazy: async () => ({ Component: (await import('./dev/UploadTest')).UploadTest }),
  });
}

export const router = createBrowserRouter(routes);
