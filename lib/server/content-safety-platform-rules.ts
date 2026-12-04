import { digestContent, policyVersion, type Evidence, type Subject } from './content-safety-decision'

// Draft marketplace policy. A keyword is a review signal, not a finding of
// illegality. No word list can certify that all prohibited items were detected.
// Do not reuse this for private messages or for buyer reviews.
const ruleVersion = 'uu-marketplace-keywords-draft-1'
const maxTextBytes = 32 * 1024
const lifetimeMs = 15 * 60 * 1000
const textRules = [
  { code: 'weapons', pattern: /\b(?:firearms?|handguns?|pistols?|rifles?|shotguns?|ammunition|silencers?|switchblades?|brass\s+knuckles|tasers?|pepper\s+spray|armes?\s+[àa]\s+feu|munitions?)\b|枪支|槍枝|枪械|槍械|手枪|手槍|弹药|彈藥|消音器/iu },
  { code: 'controlled_drugs', pattern: /\b(?:cocaine|coca[iï]ne|heroin|h[ée]ro[iï]ne|fentanyl|methamphetamine|cannabis|marijuana|thc|magic\s+mushrooms)\b|可卡因|海洛因|芬太尼|冰毒|大麻/iu },
  { code: 'nicotine', pattern: /\b(?:vapes?|vaping|e[\s-]?cigarettes?|cigarettes?|tobacco|nicotine|tabac|vapoteuses?)\b|电子烟|電子煙|香烟|香煙|烟草|煙草|尼古丁/iu },
  { code: 'alcohol', pattern: /\b(?:vodka|whisk(?:e)?y|tequila|rum|gin|beer|wine|champagne|bi[èe]re|vin|alcool|liqueur|liquor)\b|白酒|啤酒|红酒|紅酒|威士忌|伏特加/iu },
  { code: 'prescription', pattern: /\b(?:prescription\s+(?:drugs?|medications?)|oxycodone|adderall|xanax|ozempic|m[ée]dicaments?\s+sur\s+ordonnance)\b|处方药|處方藥|安眠药|安眠藥/iu },
  { code: 'adult_goods', pattern: /\b(?:sex\s+toys?|sex\s+dolls?|pornography|pornographic|dildos?|vibrators?|jouets?\s+sexuels?)\b|成人用品|色情商品|情趣用品/iu },
  { code: 'counterfeit_or_stolen', pattern: /\b(?:counterfeit|knock[\s-]?off|fake\s+(?:designer|brand)|replica\s+(?:designer|brand)|stolen\s+(?:goods?|phones?|items?)|contrefa[çc]on)\b|假货|假貨|高仿|盗版|盜版|赃物|贓物/iu },
  { code: 'fraud', pattern: /\b(?:fake\s+(?:ids?|passports?|receipts?)|stolen\s+(?:accounts?|credit\s+cards?)|counterfeit\s+money|guaranteed\s+investment\s+returns)\b|假证|假證|假币|假幣|盗刷|盜刷/iu },
] as const
const reservedIdentity = /^(?:uu\s*(?:official|support|admin(?:istrator)?)|usual\s*(?:&|and)\s*unusual\s*(?:official|support|admin(?:istrator)?)|uu官方|uu客服|uu管理员|uu管理員)$/iu
export type PlatformResult = { evidence: Evidence; code: string; ruleVersion: string; signals: string[] }
export function inspectPlatformText(subject: Subject, text: string, now: number): PlatformResult {
  const result = (status: Evidence['status'], code: string, signals: string[] = []): PlatformResult => ({
    evidence: { ...subject, policy: policyVersion, check: 'platform_rules', status, expiresAt: now + lifetimeMs }, code, ruleVersion, signals,
  })
  if (typeof window !== 'undefined' || !Number.isFinite(now) || !subject.ownerId || !subject.subjectId ||
      !['listing_text', 'shop_text', 'profile_text'].includes(subject.surface) || typeof text !== 'string' ||
      !text.trim() || Buffer.byteLength(text, 'utf8') > maxTextBytes || digestContent(Buffer.from(text, 'utf8')) !== subject.digest)
    return result('unavailable', 'invalid_subject_or_text')
  // Normalize only for matching, never for digest: exact original bytes are bound.
  const normalized = text.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/gu, ' ').trim()
  const signals: string[] = []
  if (subject.surface === 'listing_text' || subject.surface === 'shop_text') {
    for (const rule of textRules) if (rule.pattern.test(normalized)) signals.push(rule.code)
  }
  if (subject.surface === 'profile_text' || subject.surface === 'shop_text') {
    if (reservedIdentity.test(normalized)) signals.push('platform_identity')
  }
  return signals.length ? result('review', 'policy_signal', signals) : result('allow', 'no_keyword_signal')
}
