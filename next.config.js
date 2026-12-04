/* eslint import/no-commonjs: off, @typescript-eslint/no-var-requires: off, @typescript-eslint/naming-convention: off, import/order: off, jsdoc/valid-types: off -- Next.js loads this configuration as CommonJS. */
const withNextPlugins = require('next-compose-plugins')
const withBundleAnalyzer = require('@next/bundle-analyzer')({
  enabled: process.env.ANALYZE === 'true',
})
const withPWA = require('next-pwa')
const defaultRuntimeCaching = require('next-pwa/cache')

const supabaseImageHost = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
  : null

const ifdefOpts = {
  DEV: process.env.NODE_ENV === 'development',
  PROD: process.env.NODE_ENV === 'production',
  TEST: process.env.NODE_ENV === 'test',
}

/** @type {import('next').NextConfig} */
module.exports = withNextPlugins([withBundleAnalyzer, withPWA], {
  // Development launchers may opt into an isolated output directory. This
  // prevents a concurrent production build from replacing the running dev
  // server's manifests, chunks, and HMR state.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  env: {
    NEXT_PUBLIC_MESSAGES_ENV: process.env.APP_ENV || '',
    NEXT_PUBLIC_ORDER_PREVIEW: process.env.ORDER_PREVIEW_MODE || '',
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      { protocol: 'https', hostname: 'res.cloudinary.com', pathname: '/**' },
      ...(supabaseImageHost
        ? [{ protocol: 'https', hostname: supabaseImageHost, pathname: '/**' }]
        : []),
    ],
    deviceSizes: [375, 425, 768, 828, 1024, 1440, 1920, 2560],
    minimumCacheTTL: 60 * 60 * 24,
  },
  pwa: {
    dest: 'public',
    // The live marketplace homepage must use the NetworkOnly rule below.
    cacheStartUrl: false,
    dynamicStartUrl: false,
    runtimeCaching: [
      {
        // Stripe scripts, secure frames and onboarding responses must not use app caches.
        urlPattern: ({ url }) =>
          [
            'js.stripe.com',
            'hooks.stripe.com',
            'api.stripe.com',
            'connect.stripe.com',
            'connect-js.stripe.com',
          ].includes(url.hostname),
        handler: 'NetworkOnly',
        options: {},
      },
      {
        urlPattern: ({ url }) =>
          url.origin === self.location.origin &&
          url.pathname === '/api/notifications',
        handler: 'NetworkOnly',
        method: 'GET',
        options: {},
      },
      {
        // Device registration and delivery resolution must always use the live session.
        urlPattern: ({ url }) => url.origin === self.location.origin && url.pathname === '/api/web-push',
        handler: 'NetworkOnly',
        method: 'GET',
        options: { fetchOptions: { cache: 'no-store' } },
      },
      {
        urlPattern: ({ url }) => url.origin === self.location.origin && url.pathname === '/api/web-push',
        handler: 'NetworkOnly',
        method: 'POST',
        options: { fetchOptions: { cache: 'no-store' } },
      },
      {
        // Credentials and verification must never fall back to a cached response.
        urlPattern: ({ url }) =>
          url.origin === self.location.origin &&
          /^\/api\/order-domain(?:\/|$)/.test(url.pathname),
        handler: 'NetworkOnly',
        method: 'GET',
        options: {},
      },
      {
        urlPattern: ({ url }) =>
          url.origin === self.location.origin &&
          /^\/api\/order-domain(?:\/|$)/.test(url.pathname),
        handler: 'NetworkOnly',
        method: 'POST',
        options: {},
      },
      {
        // Private chat and order snapshot media must never use persistent app caches.
        urlPattern: ({ url }) =>
          /\/storage\/v1\/(?:object|render\/image)\/(?:public|sign|authenticated)\/(?:listing-images(?:-private)?|chat-images|order-snapshot-media|profile-avatars|shop-logos|review-photos)\//.test(
            url.pathname
          ),
        handler: 'NetworkOnly',
        options: { fetchOptions: { cache: 'no-store' } },
      },
      {
        urlPattern: ({ url }) =>
          url.origin === self.location.origin &&
          (url.pathname === '/' ||
            /^\/(api\/(auth|stripe|listings|listing-images|listing-media|public-shops|shop-favorites|shops|shop|profile|messages|offers|order-requests|orders|financial-capabilities)(\/|$)|home(\/|$)|auth(\/|$)|shop(\/|$)|profile\/listings(\/|$)|listings(\/|$))/.test(
              url.pathname
            ) ||
            /^\/_next\/data\/[^/]+\/(home(?:\/|\.json)|index\.json|listings(?:\/|\.json)|shop(?:\/|\.json)|profile\/listings\.json|auth\/)/.test(
              url.pathname
            )),
        handler: 'NetworkOnly',
        options: {},
      },
      {
        // Live marketplace data must not fall through to generic Workbox caches.
        // Keep the explicit boundaries above (including order-domain POST).
        urlPattern: ({ url }) =>
          url.origin === self.location.origin &&
          (/^\/api(?:\/|$)/.test(url.pathname) ||
            /^\/(seller|moderation|admin)(?:\/|$)/.test(url.pathname) ||
            /^\/_next\/data\/[^/]+\/(seller|moderation|admin)(?:\/|\.json$)/.test(
              url.pathname
            )),
        handler: 'NetworkOnly',
        method: 'GET',
        options: {},
      },
      ...defaultRuntimeCaching,
    ],
    disable: process.env.NODE_ENV !== 'production',
  },
  webpack: (config) => {
    const rules = config.module.rules

    // Ifdef loader
    rules.push({
      test: /\.tsx$/,
      use: [
        {
          loader: 'ifdef-loader',
          options: ifdefOpts,
        },
      ],
    })

    // SVGR loader
    rules.push({
      test: /\.svg$/,
      use: [
        {
          loader: '@svgr/webpack',
          options: {
            icon: true,
            svgProps: {
              fill: 'currentColor',
            },
          },
        },
      ],
    })

    return config
  },
})
