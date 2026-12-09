import { getHandlers } from '../lib/vercel.js';

export const GET = (request) => getHandlers().getListings(request);
export const PUT = (request) => getHandlers().putListings(request);
