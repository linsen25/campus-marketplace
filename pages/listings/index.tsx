import type { GetServerSideProps } from 'next'
import Head from 'next/head'

import { marketplaceAuthEntry } from '@/lib/marketplace-auth'
import { getMarketplaceSession } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'

import { MarketLayout } from '@/components/listings/market-layout'
import type { ListingFilterValues } from '@/lib/listing-filters'
import { parseListingFilters } from '@/lib/listing-filters'
import { ListingApiError } from '@/lib/listing-validation'
import { getPublicShops } from '@/lib/server/public-shop'
import { createSupabaseListingsRepository } from '@/lib/server/supabase-listings-repository'
import type { Listing } from '@/types/listing'
import type { ShopPreview } from '@/types/shop'

type ListingsPageProps = {
  listings: Listing[]
  values: ListingFilterValues
  error: string | null
  page: number
  hasNextPage: boolean
  shops: ShopPreview[]
}

export default function ListingsPage({
  values,
  listings,
  error,
  shops,
}: ListingsPageProps) {
  return (
    <>
      <Head>
        <title>Market | Usual & Unusual</title>
      </Head>
      <MarketLayout
        values={values}
        initialListings={listings}
        initialError={error}
        shops={shops}
      />
    </>
  )
}
export const getServerSideProps: GetServerSideProps<ListingsPageProps & { __uuMarketplaceActor: string }> = async ({ query: params, req, res, resolvedUrl }) => {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  const sellerSession = await getMarketplaceSession({ req, res })
  if (!sellerSession) return { redirect: { destination: marketplaceAuthEntry(resolvedUrl), permanent: false } }
  const { values, query, error } = parseListingFilters(params || {})
  const requestedPage = Number(params?.page || 1)
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const pageSize = 20
  let shops: ShopPreview[] = []
  try {
    shops = (await getPublicShops(createMarketplaceClient({ req, res }), { pageSize: 8 })).shops
  } catch {
    /* Client read owns the independent Shop loading/error state. */
  }
  try {
    const listings = error
      ? []
      : await createSupabaseListingsRepository({ req, res }).getListings({
          ...query,
          page,
          pageSize,
          channel: 'resale',
          status: 'available',
        })
    return {
      props: { __uuMarketplaceActor: sellerSession.id,
        listings,
        shops,
        values,
        error,
        page,
        hasNextPage: listings.length === pageSize,
      },
    }
  } catch (cause) {
    // eslint-disable-next-line no-param-reassign -- Set the HTTP status for the SSR error page.
    res.statusCode = 503
    return {
      props: { __uuMarketplaceActor: sellerSession.id,
        listings: [],
        shops,
        values,
        page,
        hasNextPage: false,
        error:
          cause instanceof ListingApiError
            ? cause.message
            : 'Marketplace unavailable. Please try again.',
      },
    }
  }
}
