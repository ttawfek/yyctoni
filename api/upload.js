import { getHandlers } from '../lib/vercel.js';

export const POST = (request) => getHandlers().upload(request);
