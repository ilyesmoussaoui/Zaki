import type { ComponentType } from 'react';

/**
 * The built screens of one area, by the path of their page in `packages/ui/src/surface.ts`.
 * Each area is a folder in `src` with its screens, its `messages.ts` and an `index.ts` that exports
 * this record. A screen also answers the addresses under its page, such as `/sales/invoices/:id`.
 */
export type AreaScreens = Readonly<Record<string, ComponentType>>;
