// Builds the handlers once per function instance, wired to Vercel Blob and the project's env vars.
import { createHandlers } from './handlers.js';
import { createBlobStore } from './store.js';

let handlers;
export function getHandlers() {
  handlers ??= createHandlers({
    store: createBlobStore({ token: process.env.BLOB_READ_WRITE_TOKEN }),
    env: { ADMIN_PASSWORD: process.env.ADMIN_PASSWORD, SESSION_SECRET: process.env.SESSION_SECRET },
  });
  return handlers;
}
