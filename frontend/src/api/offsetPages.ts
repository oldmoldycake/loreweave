import {
  type InfiniteData,
  type QueryKey,
  type UseInfiniteQueryOptions,
  useInfiniteQuery,
} from '@tanstack/react-query'

/** A list that loads page after page, by offset. Another key (a filter, say)
 * is another list, which starts at its first page.
 *
 * Takes the generated `…InfiniteOptions`. Only their key and function, because
 * the generated code leaves the page parameters out, and with those missing
 * TypeScript can't tell what the other fields are. */
export function useOffsetPages<
  TPage extends { items: unknown[]; total: number },
  TKey extends QueryKey,
  TPageParam,
>(
  {
    queryKey,
    queryFn,
  }: Pick<
    UseInfiniteQueryOptions<TPage, Error, InfiniteData<TPage>, TKey, TPageParam | number>,
    'queryKey' | 'queryFn'
  >,
  enabled = true,
) {
  return useInfiniteQuery<TPage, Error, InfiniteData<TPage>, TKey, TPageParam | number>({
    queryKey,
    queryFn,
    enabled,
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, page) => sum + page.items.length, 0)
      return loaded < lastPage.total ? loaded : undefined
    },
  })
}
