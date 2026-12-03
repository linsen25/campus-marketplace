const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const read = p => fs.readFileSync(p,'utf8')
const sources = ['components/home/messages-chat.tsx','components/home/messages-chat-header.tsx','components/home/message-history.tsx','components/listings/welcome-transaction-market.tsx','components/listings/welcome-resale-card.tsx','components/listings/homepage-marketplace-story.tsx']
for (const file of sources) {const result=ts.transpileModule(read(file),{fileName:file,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});assert.equal(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,file)}
const [chat,header,history,market,card,story]=sources.map(read)
assert(chat.includes('<MessagesChatHeader'));assert(header.includes('className={styles.header}'));assert(story.includes('<MessagesChatHeader'));assert(story.includes('<MessageHistory'));assert(story.includes('<OfferCard'));assert(!story.includes('<MessageRow'));assert(!story.includes('chatStyles.bubble'))
assert(history.includes('if (localExample) return'));assert(history.includes('!localExample && sent'));assert.equal((history.match(/localExample \? localExample.buyerAvatarUrl/g)||[]).length,2)
assert(market.includes('<InfiniteGrid repeat={false}'));assert(market.includes('<ShopCardPresentation demo'));assert(market.includes('<WelcomeResaleCard listing={listing}'));assert(story.includes("id: 'market'"));assert(story.includes("useState<Stage>('market')"));assert(story.includes('welcomeResaleListings[resaleIndex]'));assert(card.includes('listing = welcomeChairListing'))
console.log('PASS shared live header/history and Market entry source contracts; not real DOM/network')
