import type { GetServerSideProps } from 'next'
import Head from 'next/head'

import { Container } from '@/components/container/container'
import { BackButton } from '@/components/listings/back-button'
import { ListingForm } from '@/components/listings/listing-form'
import { marketplaceAuthEntry } from '@/lib/marketplace-auth'
import { getMarketplaceSession } from '@/lib/server/marketplace-auth'
import { createSupabaseListingsRepository } from '@/lib/server/supabase-listings-repository'
import type { Listing } from '@/types/listing'

type EditListingPageProps = { listing: Listing }

export default function EditListingPage({ listing }: EditListingPageProps) {
  return (
    <>
      <Head>
        <title>Edit {listing.title} | Usual & Unusual</title>
      </Head>
      <main className="py-8 laptop:py-12">
        <Container>
          <div className="flex flex-col gap-6">
            <BackButton href="/profile/listings" />
            <h1 className="text-2xl font-bold">Edit listing</h1>
            <ListingForm
              key={listing.id + listing.updatedAt}
              listing={listing}
            />
          </div>
        </Container>
      </main>
    </>
  )
}

export const getServerSideProps: GetServerSideProps<EditListingPageProps & { __uuMarketplaceActor: string }> = async ({ params, req, res }) => {
  const seller = await getMarketplaceSession({ req, res })
  if (!seller)
    return {
      redirect: {
        destination: marketplaceAuthEntry(`/listings/${params?.id}/edit`),
        permanent: false,
      },
    }
  if (typeof params?.id !== 'string') return { notFound: true }
  const repository = createSupabaseListingsRepository({ req, res })
  const listing = await repository.getListing(params.id)
  if (!listing) return { notFound: true }
  const mine = await repository.getMyListings()
  if (!mine.some((item) => item.id === listing.id)) return { notFound: true }
  return { props: { __uuMarketplaceActor: seller.id, listing } }
}
