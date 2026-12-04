import type { GetServerSideProps } from 'next'
import Head from 'next/head'

import { marketplaceAuthEntry } from '@/lib/marketplace-auth'
import { getMarketplaceSession } from '@/lib/server/marketplace-auth'
import { createMarketplaceClient } from '@/lib/supabase/server'

import { ShopPage } from '@/components/shops/shop-page'
import { getPublicShop } from '@/lib/server/public-shop'
import type { PublicShop } from '@/types/shop'

type ShopPageProps = { result?: PublicShop; message?: string }
export default function PublicShopPage({
  result: props,
  message,
}: ShopPageProps) {
  if (!props)
    return (
      <main>
        <p role="status">{message}</p>
      </main>
    )
  return (
    <>
      <Head>
        <title>{props.shop.shopName} | Usual &amp; Unusual</title>
      </Head>
      <ShopPage {...props} />
    </>
  )
}

export const getServerSideProps: GetServerSideProps<ShopPageProps & { __uuMarketplaceActor: string }> = async ({
  params,
  req,
  res,
  resolvedUrl,
}) => {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  const sellerSession = await getMarketplaceSession({ req, res })
  if (!sellerSession) return { redirect: { destination: marketplaceAuthEntry(resolvedUrl), permanent: false } }
  const username = params?.username
  if (typeof username !== 'string') return { notFound: true }
  try {
    const result = await getPublicShop(createMarketplaceClient({ req, res }), username, { pageSize: 15 })
    if (result.state === 'not_found') return { notFound: true }
    if (result.state === 'unavailable')
      return { props: { __uuMarketplaceActor: sellerSession.id, message: 'This shop is temporarily unavailable.' } }
    if (username !== result.shop.username)
      return {
        redirect: {
          destination: `/listings?shop=${encodeURIComponent(
            result.shop.username
          )}`,
          permanent: false,
        },
      }
    return {
      redirect: {
        destination: `/listings?shop=${encodeURIComponent(
          result.shop.username
        )}`,
        permanent: false,
      },
    }
  } catch {
    // eslint-disable-next-line no-param-reassign -- SSR must distinguish an unavailable data source from a missing Shop.
    res.statusCode = 503
    return { props: { __uuMarketplaceActor: sellerSession.id, message: 'Shop unavailable. Please retry.' } }
  }
}
