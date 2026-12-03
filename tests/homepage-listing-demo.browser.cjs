// Browser integration regression. See docs/HOMEPAGE_DESIGN.md for prerequisites.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const assert = require('assert/strict')
;(async () => {
  const b = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE,
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  try {
    for (const width of [390, 1280, 1536]) {
      const p = await b.newPage({
        viewport: { width, height: 900 },
        serviceWorkers: 'block',
      })
      const errors = []
      p.on('pageerror', (e) => errors.push(e.message))
      await p.goto((process.env.BASE_URL || 'http://localhost:3100') + '/')
      const section = p.locator('[data-home-section=listing-demo]')
      await section.waitFor({ state: 'attached' })
      await p.waitForTimeout(700)
      assert.equal(await section.locator('[data-demo-enter]').count(), 4)
      const placement = await section.evaluate((e) => ({
        parallax: document
          .querySelector('[data-slot=hero-parallax]')
          .compareDocumentPosition(e),
        footer: e.compareDocumentPosition(
          document.querySelector(
            'footer[aria-label="About Campus Marketplace"]'
          )
        ),
      }))
      assert(placement.parallax & 4)
      assert(placement.footer & 4)
      await section.scrollIntoViewIfNeeded()
      await p.waitForTimeout(1200)
      const trigger = section.locator('[data-slot=expandable-card]')
      assert((await trigger.innerText()).includes('CA$45'))
      assert((await section.innerText()).includes('Alex'))
      const square = await trigger.locator('img').boundingBox()
      assert(Math.abs(square.width / square.height - 1) < 0.01)
      const video = p.getByLabel('Campus life photography')
      const v = await video.boundingBox()
      assert.equal(await video.getByRole('button').count(),4)
      assert.equal(await section.getByRole('button',{name:'Pause slideshow'}).count(),0)
      await video.getByRole('button',{name:'Second life',exact:true}).click()
      await p.waitForTimeout(800)
      assert.equal(await video.getByRole('button',{name:'Second life'}).getAttribute('aria-pressed'),'true')
      assert(await section.locator('[data-welcome-resale-gallery]').getByText('Give good things a second life.',{exact:true}).isVisible())
      await video.getByRole('button',{name:'Community',exact:true}).click()
      assert.equal(await video.getByRole('button',{name:'Community'}).getAttribute('aria-pressed'),'true')
      assert(Math.abs(v.width / v.height - (width <= 520 ? 4 / 3 : 5 / 2)) < 0.03)
      const geo = await section.evaluate(el => {
        const r = x => x.getBoundingClientRect()
        return { section: r(el).width, gallery: r(el.querySelector('[data-demo-enter="video"]')).width,
          above: r(el.querySelector('[data-demo-enter="video"]')).bottom <= r(el.querySelector('[data-demo-enter="card"]')).top,
          card: r(el.querySelector('[data-demo-enter="card"]')).toJSON(), copy: r(el.querySelector('[data-demo-enter="copy"]')).toJSON() }
      })
      assert(Math.abs(geo.section - geo.gallery) < 1)
      assert(geo.above)
      if (width < 768) assert(geo.copy.top >= geo.card.bottom)
      else assert(geo.copy.left > geo.card.right)
      await p.screenshot({
        path:
          (process.env.SCREENSHOT_DIR || require('node:os').tmpdir()) +
          '/listing-section-' +
          width +
          '.png',
      })
      await trigger.scrollIntoViewIfNeeded()
      const y = await p.evaluate(() => scrollY)
      await trigger.click()
      const dialog = p.getByRole('dialog',{name:'Wooden accent chair',exact:true})
      await dialog.waitFor()
      await p.waitForTimeout(1000)
      assert(
        await p.evaluate(
          () =>
            document.body.style.overflow === 'hidden' &&
            document.getElementById('__next').hasAttribute('inert')
        )
      )
      const d = await dialog.boundingBox()
      assert(await dialog.locator('[data-listing-thumbnails]').count() >= 1)
      assert(width < 768 ? d.width > width * 0.9 : d.width > square.width * 1.8)
      await p.screenshot({
        path:
          (process.env.SCREENSHOT_DIR || require('node:os').tmpdir()) +
          '/listing-expanded-' +
          width +
          '.png',
      })
      await dialog
        .getByRole('button', { name: 'Add to favorites' })
        .click()
      assert.equal(
        await dialog
          .getByRole('button', { name: 'Remove from favorites' })
          .getAttribute('aria-pressed'),
        'true'
      )
      await dialog.getByRole('button', { name: 'Make New Offer' }).click()
      assert(await dialog.getByRole('status').getByText(/No offer has been sent/).isVisible())
      await dialog.getByRole('button', { name: 'Contact Seller' }).click()
      assert(
        await dialog
          .getByText(
            'This is an example listing. No seller has been contacted.'
          )
          .isVisible()
      )
      await p.keyboard.press('Tab')
      assert(await dialog.evaluate((e) => e.contains(document.activeElement)))
      await p.mouse.wheel(0, 550)
      await p.keyboard.press('Escape')
      await dialog.waitFor({ state: 'detached' })
      await p.waitForTimeout(300)
      assert.equal(await p.evaluate(() => scrollY), y)
      assert(await trigger.evaluate((e) => e === document.activeElement))
      await trigger.click()
      await p.waitForTimeout(700)
      await p
        .getByRole('dialog')
        .getByRole('button', { name: 'Close product details', exact: true })
        .click()
      await p.getByRole('dialog').waitFor({ state: 'detached' })
      await p.waitForTimeout(200)
      assert.equal(await p.evaluate(() => scrollY), y)
      if (width >= 768) {
        await trigger.click()
        await p.waitForTimeout(700)
        await p.mouse.click(3, 3)
        await p.getByRole('dialog').waitFor({ state: 'detached' })
      }
      await section.locator('[data-demo-enter="copy"]').scrollIntoViewIfNeeded()
      await p.waitForTimeout(900)
      await p.evaluate(() => scrollTo(0, 0))
      await p.waitForTimeout(150)
      assert(
        (
          await section
            .locator('[data-demo-enter]')
            .evaluateAll((es) => es.map((e) => +getComputedStyle(e).opacity))
        ).every((x) => x === 1),
        'entrance never replays'
      )
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      )
      assert.deepEqual(errors, [])
      console.log(
        'PASS',
        width,
        'ratios/placement/actions/lock/focus/escape/close/once'
      )
      await p.close()
    }
  } finally {
    await b.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
