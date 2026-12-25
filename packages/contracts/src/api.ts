/** Everything the client ERP may call, one file per area. Names must be unique across them. */
export * from './auth.js';
export * from './catalog.js';
export * from './clients.js';
export * from './inventory.js';
export * from './purchasing.js';
export * from './sales.js';
export * from './treasury.js';
/** Declared by clients and by treasury. The payment screens need this one. */
export { openItem } from './treasury.js';
