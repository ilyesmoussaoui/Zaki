import {
  ApiError,
  type ApiClient,
  type CallInput,
  type CallOptions,
  type Endpoint,
  type ResponseOf,
} from '@zaki/contracts';
import {
  keepPreviousData,
  MutationCache,
  QueryCache,
  QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
} from '@tanstack/react-query';

/** The cache key of an endpoint. Without input, it matches every call to that endpoint. */
export const keyOf = <E extends Endpoint>(endpoint: E, input?: CallInput<E>): QueryKey =>
  input === undefined ? [endpoint.id] : [endpoint.id, input];

export function createQueryClient(onSignedOut: () => void): QueryClient {
  const watch = (error: Error) => {
    if (error instanceof ApiError && error.problem.code === 'auth.unauthenticated') onSignedOut();
  };
  return new QueryClient({
    queryCache: new QueryCache({ onError: watch }),
    mutationCache: new MutationCache({ onError: watch }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // An answer from the server is final. Only a lost connection is worth another try.
        retry: (count, error) => !(error instanceof ApiError) && count < 2,
      },
    },
  });
}

interface PageQuery {
  query: { cursor?: string | undefined };
}

type ItemOf<E extends Endpoint> = ResponseOf<E> extends { items: (infer Item)[] } ? Item : never;

/** Query hooks bound to an application's client. The screens name an endpoint, never a URL. */
export function createApiHooks(call: ApiClient) {
  function useApi<E extends Endpoint>(
    endpoint: E,
    input: CallInput<E>,
    {
      enabled = true,
      keepPrevious = false,
      every,
    }: {
      enabled?: boolean;
      keepPrevious?: boolean;
      /** Asks again after this many milliseconds, while the page is in sight. */
      every?: number;
    } = {},
  ) {
    return useQuery<ResponseOf<E>>({
      queryKey: keyOf(endpoint, input),
      queryFn: ({ signal }) => call(endpoint, input, { signal }),
      enabled,
      ...(every === undefined ? {} : { refetchInterval: every }),
      ...(keepPrevious ? { placeholderData: keepPreviousData } : {}),
    });
  }

  /** Follows the keyset cursor of a list, keeping earlier pages on screen. */
  function useApiPages<E extends Endpoint>(endpoint: E, input: CallInput<E> & PageQuery) {
    const result = useInfiniteQuery({
      queryKey: [...keyOf(endpoint, input), 'pages'],
      queryFn: async ({ pageParam, signal }) =>
        (await call(
          endpoint,
          { ...input, query: { ...input.query, cursor: pageParam ?? undefined } } as CallInput<E>,
          { signal },
        )) as { items: ItemOf<E>[]; nextCursor: string | null },
      initialPageParam: null as string | null,
      getNextPageParam: (last) => last.nextCursor,
      placeholderData: keepPreviousData,
    });
    return { ...result, items: result.data?.pages.flatMap((page) => page.items) };
  }

  /** Runs an action, then refreshes every query of the endpoints it affects. */
  function useAction<E extends Endpoint>(
    endpoint: E,
    {
      refresh = [],
      onDone,
    }: { refresh?: readonly Endpoint[]; onDone?: (answer: ResponseOf<E>) => void } = {},
  ) {
    const client = useQueryClient();
    return useMutation<ResponseOf<E>, Error, CallInput<E> & { options?: CallOptions }>({
      mutationFn: ({ options, ...input }) => call(endpoint, input as CallInput<E>, options),
      onSuccess: async (answer) => {
        onDone?.(answer);
        await Promise.all(
          refresh.map((other) => client.invalidateQueries({ queryKey: keyOf(other) })),
        );
      },
    });
  }

  return { useApi, useApiPages, useAction };
}
