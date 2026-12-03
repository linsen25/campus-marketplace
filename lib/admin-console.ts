import type { ReportRow } from '@/lib/shop-report'
export type AdminAccess = { viewerId: string; role: 'administrator' | 'auditor' | 'report_moderator'; reports: boolean; audit: boolean; platform: boolean }
export type AdminOverview = { access: AdminAccess; reports: { pending: number; upheld: number; dismissed: number } | null; platform: { profiles: number; shops: number; availableListings: number; visibleReviews: number; totalListings?: number; listingFavorites?: number; shopFavorites?: number; totalReviews?: number; writtenComments?: number; reviewReplies?: number } | null }
export type AdminCursor = { at: string; id: string }
export type AdminPage<T> = { access: AdminAccess; rows: T[]; next: AdminCursor | null }
export type AdminAuditRow = { id: string; targetKind: string; targetName: string; moderatorId: string; decision: 'upheld' | 'dismissed' | null; communication?: 'reply' | 'warning' | 'correction' | null; note: string; decidedAt: string }
export type AdminReports = AdminPage<ReportRow>
