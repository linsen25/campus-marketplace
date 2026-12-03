export type ReportKind = 'shop' | 'seller' | 'product' | 'review'
export const reportReasons: Readonly<Record<ReportKind, readonly (readonly [string, string])[]>> = {
  "shop": [
    [
      "logo",
      "Shop logo issue"
    ],
    [
      "name",
      "Shop name issue"
    ],
    [
      "description",
      "Description issue"
    ],
    [
      "about",
      "About the Shop issue"
    ],
    [
      "prohibited_products",
      "Prohibited products"
    ],
    [
      "fraud",
      "Fraud or scam"
    ],
    [
      "misleading",
      "Misleading shop information"
    ],
    [
      "harassment",
      "Harassment or inappropriate content"
    ],
    [
      "other",
      "Other"
    ]
  ],
  "seller": [
    [
      "avatar",
      "Profile photo issue"
    ],
    [
      "name",
      "Username / display name issue"
    ],
    [
      "about",
      "About the Seller issue"
    ],
    [
      "fraud",
      "Fraud or scam"
    ],
    [
      "harassment",
      "Harassment or inappropriate content"
    ],
    [
      "other",
      "Other"
    ]
  ],
  "product": [
    [
      "photo",
      "Photo issue"
    ],
    [
      "title",
      "Title issue"
    ],
    [
      "description",
      "Description issue"
    ],
    [
      "misleading",
      "Misleading price or condition"
    ],
    [
      "prohibited_products",
      "Prohibited product"
    ],
    [
      "counterfeit",
      "Counterfeit product"
    ],
    [
      "other",
      "Other"
    ]
  ],
  "review": [
    [
      "photo",
      "Review photo issue"
    ],
    [
      "comment",
      "Review comment issue"
    ],
    [
      "spam",
      "Spam or fake review"
    ],
    [
      "harassment",
      "Harassment or offensive content"
    ],
    [
      "privacy",
      "Personal information"
    ],
    [
      "other",
      "Other"
    ]
  ]
} as const
export const reportTitles: Record<ReportKind, string> = { shop: 'Report Shop', seller: 'Report Seller', product: 'Report Product', review: 'Report Review' }
export type ReportStatus = 'pending' | 'dismissed' | 'upheld'
export type ReportReceipt = { reportId: string; outcome: 'received' | 'already_pending' }
export type ReportRow = { id: string; targetId: string; targetKind: ReportKind; targetName: string; reason: string; photoId: string | null; evidence: Record<string, unknown>; details: string; status: ReportStatus; createdAt: string; decision: 'dismissed' | 'upheld' | null; note: string | null; decidedAt: string | null }
export const reportTextLimit = 1000
export const reportUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
export const validReportKind = (value: unknown): value is ReportKind => typeof value === 'string' && Object.prototype.hasOwnProperty.call(reportReasons, value)
export const validReportReason = (kind: ReportKind, value: unknown): value is string => reportReasons[kind].some(([reason]) => reason === value)
export const validReportText = (value: unknown): value is string => typeof value === 'string' && Array.from(value).length <= reportTextLimit && !value.includes('\0')
export const validReportStatus = (value: unknown): value is ReportStatus => value === 'pending' || value === 'dismissed' || value === 'upheld'
export function reportPhotoId(kind: ReportKind, targetId: string, url: string): string | null {
  const prefix = kind === 'product' ? '/api/listing-media/' : kind === 'review' ? '/api/reviews/photos/' : ''
  if (!prefix || !url.startsWith(prefix)) return null
  const rest = url.slice(prefix.length)
  const id = kind === 'review' ? rest.split('?')[0] : rest
  if (!reportUuid(id)) return null
  return kind === 'review' && rest !== `${id}?reviewId=${targetId}` ? null : id
}
