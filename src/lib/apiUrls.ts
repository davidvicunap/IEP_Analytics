// API paths shared by the browser hooks and the server render that seeds them (seed.tsx).
export const NOTES_URL = "/api/research";
export const TRADES_URL = "/api/trades";
export const earningsUrl = (symbol: string) => `/api/earnings/${encodeURIComponent(symbol)}`;
export const kpisUrl = (symbol: string) => `/api/sec/kpis/${encodeURIComponent(symbol)}`;
export const scoresUrl = (symbol: string) => `/api/scores/${encodeURIComponent(symbol)}`;
export const profileUrl = (symbol: string) => `/api/profile/${encodeURIComponent(symbol)}`;
