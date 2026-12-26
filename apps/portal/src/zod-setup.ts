import { z } from 'zod';

// Zod tests for `eval` as soon as an object schema is created, and the Content-Security-Policy
// reports that test as a blocked script. The contracts create theirs while they are imported, so
// main.tsx must import this file before anything else.
z.config({ jitless: true });
