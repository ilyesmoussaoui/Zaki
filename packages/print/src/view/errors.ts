/** The snapshot contradicts itself. A bug in the module that built it, never a user error. */
export class PrintDataError extends Error {
  override readonly name = 'PrintDataError';
}
