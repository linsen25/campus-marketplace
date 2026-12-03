const { TEST_PICTURES } = require('../scripts/lib/test-pictures.cjs')
/* global window,document,getComputedStyle */
// Local Welcome prototypes only; real expandable Listing and PulseHeart primitives.
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict'),
  cp = require('node:child_process')

async function checkOverlay(heart) {
  const actual = await heart.evaluate((el) => {
    const style = getComputedStyle(el),
      svg = getComputedStyle(el.querySelector('svg'))
    return {
      background: style.backgroundColor,
      blur: style.backdropFilter,
      stroke: svg.stroke,
      fill: svg.fill,
      liked: el.dataset.liked,
      width: el.offsetWidth,
      height: el.offsetHeight,
    }
  })
  assert(
    ['rgba(25, 25, 25, 0.6)', 'rgba(25, 25, 25, 0.72)'].includes(
      actual.background
    )
  )
  assert.equal(actual.blur, 'blur(4px)')
  assert.equal(
    actual.stroke,
    actual.liked === 'true' ? 'rgb(217, 121, 145)' : 'rgb(250, 250, 250)'
  )
  assert.equal(actual.fill, actual.liked === 'true' ? actual.stroke : 'none')
  assert(actual.width >= 41 && actual.height >= 41)
}

const { root, build } = require('./message-payload.browser.cjs')
const aliases = require('./browser-fixture-mocks.cjs')(root)
fs.writeFileSync(
  path.join(root, 'landing-link.tsx'),
  `import React from 'react';export const Link=props=><a {...props}/>;`
)
aliases['@ui/link/link'] = path.join(root, 'landing-link.tsx')
fs.writeFileSync(
  path.join(root, 'entry.tsx'),
  `import 'tailwindcss/src/css/preflight.css';import '@/components/animata/button/shining-button.css';import React from 'react';import {createRoot} from 'react-dom/client';import {LazyMotion,domAnimation} from 'framer-motion';import {HomepageListingDemo} from '@/components/listings/homepage-listing-demo';import {HomepageShopDemo} from '@/components/listings/homepage-shop-demo';window.actions=[];window.requests=[];createRoot(document.getElementById('root')).render(<LazyMotion features={domAnimation}><HomepageListingDemo/><HomepageShopDemo/></LazyMotion>);`
)
fs.writeFileSync(
  path.join(root, 'index.html'),
  '<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#0b0b0b;color:#fff;font-family:Arial}html{scrollbar-gutter:stable}</style><div id="root"></div><script src="bundle.js"></script>'
)
const head = (file) =>
  cp.execFileSync('git', ['show', 'HEAD:' + file]).toString()
for (const file of [
  'components/listings/market-listing-feed.tsx',
])
  assert.equal(
    fs.readFileSync(file, 'utf8').replaceAll('\r', ''),
    head(file).replaceAll('\r', ''),
    'shared component/layout untouched ' + file
  )
for (const file of ['components/listings/homepage-listing-demo.tsx', 'components/listings/homepage-shop-demo.tsx']) {
  const source = fs.readFileSync(file, 'utf8')
  assert(source.includes(file.includes('homepage-listing-demo') ? '<WelcomeResaleGallery />' : '<WelcomeResaleGallery variant="shop" />'), 'local licensed photo replaces video placeholder: ' + file)
  assert(!source.includes('video placeholder'), 'old placeholder removed: ' + file)
}
async function run() {
  await build(aliases)
  fs.unlinkSync(path.join(root, 'entry.tsx'))
  fs.unlinkSync(path.join(root, 'landing-link.tsx'))
  const {
    chromium,
  } = require('./artifacts/browser-tools/node_modules/playwright-core')
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  })
  try {
    for (const width of [390, 430, 820, 1280, 1536])
      for (const reducedMotion of ['reduce', 'no-preference']) {
        const p = await browser.newPage({
          viewport: { width, height: 900 },
          reducedMotion,
        })
        p.setDefaultTimeout(7000)
        let network = 0
        const errors = []
        p.on('pageerror', (e) => errors.push(e.message))
        await p.route('**/*', (r) => {
          const u = new URL(r.request().url())
          if (u.origin === 'http://localhost:4177') {
            if (/^\/static\/images\/uu-welcome-(campus|maker|crafts|market|books|flea|friends)-\d+\.jpg$/.test(u.pathname)) return r.fulfill({path: 'public' + u.pathname, contentType: 'image/jpeg'})
            if (u.pathname === '/static/images/default-avatar.png') return r.fulfill({path: 'public' + u.pathname, contentType:'image/png'})
            if (u.pathname === '/')
              return r.fulfill({
                path: path.join(root, 'index.html'),
                contentType: 'text/html',
              })
            if (u.pathname === '/bundle.js')
              return r.fulfill({
                path: path.join(root, 'bundle.js'),
                contentType: 'application/javascript',
              })
            if (
              [TEST_PICTURES.chair, TEST_PICTURES.jewelry].includes(u.pathname)
            )
              return r.fulfill({
                path: 'public' + u.pathname,
                contentType: 'image/webp',
              })
          }
          network++
          return r.abort()
        })
        await p.goto('http://localhost:4177/')
        const listing = p.locator('[data-home-section="listing-demo"]'),
          shop = p.locator('[data-home-section="shop-demo"]')
        await listing.scrollIntoViewIfNeeded()
        await p.waitForTimeout(850)
        const trigger = listing.getByRole('button', {name: /Open example listing/})
        await trigger.waitFor()
        for (const copy of ['CA$45','Wooden accent chair','Good','Home & Dorm']) assert((await trigger.textContent()).includes(copy))
        assert((await listing.textContent()).includes('Alex'))
        const heart = listing.getByRole('button', {name:'Add to favorites',exact:true})
        await checkOverlay(heart)
        await heart.click()
        assert.equal(await listing.getByRole('button',{name:'Remove from favorites',exact:true}).getAttribute('aria-pressed'),'true')
        assert.equal(await p.getByRole('dialog').count(),0)
        await listing.getByRole('button',{name:'Remove from favorites',exact:true}).click()
        const gallery = listing.locator('[data-welcome-resale-gallery]')
        await gallery.getByRole('button',{name:'Second life',exact:true}).click()
        await p.waitForTimeout(850)
        assert.equal(await gallery.getByRole('button',{name:'Second life',exact:true}).getAttribute('aria-pressed'),'true')
        assert(await gallery.getByText('Give good things a second life.',{exact:true}).isVisible())
        await trigger.click()
        const dialog = p.getByRole('dialog',{name:'Wooden accent chair',exact:true})
        await dialog.waitFor()
        await p.waitForTimeout(600)
        for (const copy of ['Alex','Furniture','UU Pay','Meeting','On campus','Description','Home & Dorm']) assert((await dialog.textContent()).includes(copy))
        assert.equal(await dialog.locator('[data-listing-thumbnails]').count(),2)
        assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
        await dialog.getByRole('button',{name:'Contact Seller',exact:true}).click()
        assert(await dialog.getByText('This is an example listing. No seller has been contacted.').isVisible())
        await dialog.getByRole('button',{name:'Make New Offer',exact:true}).click()
        assert(await dialog.getByText(/No offer has been sent/).isVisible())
        await dialog.getByRole('button',{name:'Add to favorites',exact:true}).click()
        assert.equal(await dialog.getByRole('button',{name:'Remove from favorites',exact:true}).getAttribute('aria-pressed'),'true')
        await dialog.getByRole('button',{name:'Close product details',exact:true}).click()
        await dialog.waitFor({state:'hidden'})
        await p.waitForTimeout(700)
        assert.equal(await listing.getByRole('button',{name:'Remove from favorites',exact:true}).getAttribute('aria-pressed'),'true')
        await shop.scrollIntoViewIfNeeded()
        await p.waitForTimeout(850)
        const card = shop.getByRole('article', {
          name: 'Luna Studio demo shop',
          exact: true,
        })
        assert.equal(
          await shop.locator('[data-slot="expandable-card"]').count(),
          0,
          'Shop never expands'
        )
        for (const copy of [
          'Luna Studio',
          'Handmade jewelry & accessories',
          'Western email verified',
          '4.9',
          '24 reviews',
          '68 items sold',
          'Illustrative demo figures',
        ])
          assert((await card.textContent()).includes(copy))
        assert.equal(await card.locator('a').count(), 0)
        await p.waitForFunction(
          () =>
            document.querySelector('[data-welcome-shop-card] img')
              ?.naturalWidth > 0
        )
        const shopStyle = await card.evaluate((el) => {
          const media = el.firstElementChild,
            c = el.getBoundingClientRect(),
            m = media.getBoundingClientRect(),
            button = el.querySelector(
              'button[aria-label="Go to shop (demo only)"]'
            ),
            b = button.getBoundingClientRect()
          return {
            bg: getComputedStyle(el).backgroundColor,
            radius: getComputedStyle(el).borderRadius,
            ratio: m.width / m.height,
            fraction: m.height / c.height,
            fit: getComputedStyle(media.querySelector('img')).objectFit,
            title: getComputedStyle(el.querySelector('h3')).fontSize,
            ctaHeight: b.height,
            ctaWidth: b.width,
            infoWidth: button.parentElement.clientWidth,
            hasArrow: !!button.querySelector('svg'),
          }
        })
        assert.equal(shopStyle.bg, 'rgb(27, 21, 35)')
        assert.equal(shopStyle.radius, '16px')
        if (width < 768) {
          assert(Math.abs(shopStyle.ratio - 1) < 0.01)
          assert(
            shopStyle.fraction > 0.5 && shopStyle.fraction < 0.68,
            'mobile card unchanged'
          )
        }
        assert.equal(
          await shop
            .getByRole('heading', {
              name: 'Create your own storefront',
              exact: true,
            })
            .count(),
          1
        )
        assert.equal(
          await shop
            .getByText(
              'Give your business an identity, organize products, understand sales, and build a reputation through customer reviews.',
              { exact: true }
            )
            .count(),
          1
        )
        assert.equal(
          await shop
            .getByText('Shop is designed as a paid membership; automated subscription billing is not yet available.', { exact: true })
            .count(),
          1
        )
        assert.equal(shopStyle.fit, 'cover')
        assert.equal(shopStyle.title, '28px')
        assert(shopStyle.ctaHeight >= 52 && shopStyle.hasArrow)
        assert(
          Math.abs(shopStyle.ctaWidth - (shopStyle.infoWidth - 44)) < 1,
          'CTA fills padded content width'
        )
        await card.locator('img').click()
        assert.equal(
          await p.getByRole('dialog').count(),
          0,
          'Shop image does not expand'
        )
        console.log('SHOP', width, reducedMotion, JSON.stringify(shopStyle))

        assert.equal(
          await card.locator('img').getAttribute('src'),
          TEST_PICTURES.jewelry
        )
        await card
          .getByRole('button', { name: 'Favorite demo shop', exact: true })
          .click()
        assert.equal(
          await card
            .getByRole('button', {
              name: 'Unfavorite demo shop',
              exact: true,
            })
            .getAttribute('aria-pressed'),
          'true'
        )
        await p.waitForTimeout(650)
        await card
          .getByRole('button', { name: 'Unfavorite demo shop', exact: true })
          .focus()
        await p.keyboard.press('Space')
        assert.equal(
          await card
            .getByRole('button', { name: 'Favorite demo shop', exact: true })
            .getAttribute('aria-pressed'),
          'false'
        )
        await card
          .getByRole('button', {
            name: 'Go to shop (demo only)',
            exact: true,
          })
          .click()
        assert.equal(await p.getByRole('dialog').count(), 0)
        assert.equal(new URL(p.url()).pathname, '/')
        for (const section of [listing, shop]) {
          await section.scrollIntoViewIfNeeded()
          await p.waitForTimeout(150)
          const geo = await section.evaluate((el) => {
            const box = (e) => e.getBoundingClientRect().toJSON()
            const card = el.querySelector('[data-demo-enter="card"]'),
              image =
                card.querySelector(
                  '[data-slot="expandable-card"] > span:first-child'
                ) || card.querySelector('article > div:first-child')
            return {
              card: box(card),
              image: box(image),
              heart: box(card.querySelector('button[aria-pressed]')),
              video: box(el.querySelector('[data-demo-enter="video"]')),
              slot: box(el.querySelector('[aria-label="Campus life photography"], [aria-label="Independent market stall photography"]')),
              copy: box(el.querySelector('[data-demo-enter="copy"]')),
              section: box(el),
              caption: el.querySelector('[data-demo-enter="copy"]')
                .textContent,
              slotCSS: {
                bg: getComputedStyle(
                  el.querySelector('[aria-label="Campus life photography"], [aria-label="Independent market stall photography"]')
                ).backgroundColor,
                radius: getComputedStyle(
                  el.querySelector('[aria-label="Campus life photography"], [aria-label="Independent market stall photography"]')
                ).borderRadius,
              },
            }
          })
          assert(
            geo.heart.width >= 44 && geo.heart.height >= 44,
            'heart touch target'
          )
          assert(
            geo.heart.x >= geo.image.x &&
              geo.heart.x + geo.heart.width <= geo.image.right,
            'heart inside image right'
          )
          assert(
            geo.heart.y >= geo.image.y && geo.heart.y < geo.image.y + 30,
            'heart top-right'
          )
          if (
            (await section.getAttribute('data-home-section')) === 'listing-demo'
          ) {
            assert(
              Math.abs(geo.image.width / geo.image.height - 1) < 0.01,
              'collapsed media square'
            )
            assert(
              Math.abs(geo.heart.y - geo.image.y - 12) < 1,
              'collapsed heart top inset'
            )
            assert(
              Math.abs(geo.image.right - geo.heart.x - geo.heart.width - 12) <
                1,
              'collapsed heart right inset'
            )
            assert.equal(
              await section
                .locator('[data-demo-enter="card"] img')
                .first()
                .evaluate((el) => getComputedStyle(el).objectFit),
              'cover'
            )
          }
          const resale=(await section.getAttribute('data-home-section'))==='listing-demo'
          assert(Math.abs(geo.slot.width / geo.slot.height - (width<=520 ? 4/3 : 5/2)) < 0.03)
          assert(Math.abs(geo.video.width - geo.section.width) < 1, 'full-width gallery')
          assert(geo.video.bottom <= geo.card.top, 'gallery above card')
          if (!resale) assert(geo.caption.includes('automated subscription billing is not yet available.'))
          if (width < 768) assert(geo.copy.top >= geo.card.bottom)
          else assert(geo.copy.left > geo.card.right)
          if (reducedMotion === 'reduce')
            await section.screenshot({
              path:
                'tests/artifacts/welcome-card-' +
                width +
                '-' +
                (await section.getAttribute('data-home-section')) +
                '.png',
            })
        }
        assert(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth
          )
        )
        assert.deepEqual(await p.evaluate(() => window.requests), [])
        assert.deepEqual(errors, [])
        assert.equal(network, 0)
        console.log(
          'PASS',
          width,
          reducedMotion,
          'Listing hierarchy/reveal/hearts; Shop fixed/demo stats/no-op CTA; full-width galleries and product story rows, responsive/no overflow/no API'
        )
        await p.close()
      }
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
