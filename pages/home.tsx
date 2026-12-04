import type { GetServerSideProps } from 'next'
import Head from 'next/head'

import { marketplaceAuthEntry } from '@/lib/marketplace-auth'
import { getMarketplaceSession } from '@/lib/server/marketplace-auth'

import { AnimatedSidebarDemo } from '@/components/home/animated-sidebar-demo'
import { OrderVisualProvider } from '@/components/home/order-visual-context'

export default function HomePage() {
  return (
    <>
      <Head>
        <title>Home | Usual & Unusual</title>
      </Head>
      <OrderVisualProvider>
        <AnimatedSidebarDemo />
      </OrderVisualProvider>
    </>
  )
}

export const getServerSideProps: GetServerSideProps = async ({ req, res, resolvedUrl }) => {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0')
  const seller = await getMarketplaceSession({ req, res })
  if (!seller) return { redirect: { destination: marketplaceAuthEntry(resolvedUrl), permanent: false } }
  return { props: { __uuMarketplaceActor: seller.id } }
}
