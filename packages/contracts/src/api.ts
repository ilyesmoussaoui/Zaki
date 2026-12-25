/** What the client ERP may call. One file per area; names must be unique across them. */
export * from './auth.js';
export * from './company.js';
export { files } from './files.js';
export * from './catalog.js';
export * from './inventory.js';
export * from './lots.js';
export * from './deposits.js';
export * from './purchasing.js';
export * from './clients.js';
export * from './sales.js';
export * from './treasury.js';
export { prints, printTemplates } from './printing.js';
export { customFields } from './custom-fields.js';
export * from './payroll.js';
export * from './accounting.js';
export * from './fiscal.js';
export * from './audit.js';
export { deliveryRoutes, vanAnomalies, vanDrivers, vanTours, vehicles } from './vans.js';
