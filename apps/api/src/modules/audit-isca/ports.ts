/** Which server this is. A company's records are only validated by its home node. */
export type OwnNode =
  { readonly kind: 'CLOUD' } | { readonly kind: 'LOCAL_SERVER'; readonly publicKeyPem: string };
