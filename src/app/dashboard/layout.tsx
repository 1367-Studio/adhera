import { redirect } from "next/navigation"
import { auth } from "@/lib/auth/config"
import { UserProvider, type SessionUser } from "@/lib/user-context"
import { resolvePermissions } from "@/lib/permissions"
import { AppSidebar } from "@/components/layout/app-sidebar"
import { Header } from "@/components/layout/header"
import { PastDueBanner } from "@/components/layout/past-due-banner"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { TopLoader } from "@/components/top-loader"
import { prisma } from "@/lib/prisma/client"
import { parseModules, deriveModulesForPlan } from "@/lib/modules"
import { parseMemberCardSettings } from "@/lib/member-card/settings"
import { resolveDocumentBranding, canUseCustomBranding } from "@/lib/plan-limits"
import { getPublicSiteUrl } from "@/lib/public-site-url"
import { HelpPopupQueue } from "@/components/layout/help-popup-queue"
import { DashboardMain } from "@/app/dashboard/dashboard-main"
import { SubscriptionUpgradeModal } from "@/components/billing/subscription-upgrade-modal"
import { getPricingInfo } from "@/lib/stripe"
import { PlatformLegalValidationModal } from "@/components/dashboard/platform-legal-validation-modal"
import { pendingPlatformValidations } from "@/lib/legal/platform-validation"

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session?.user) redirect("/login")

  const u = session.user as SessionUser
  if (u.role === "SUPER_ADMIN") redirect("/backoffice")
  if (u.role === "MEMBRE")      redirect(u.associationSlug ? `/portal/${u.associationSlug}` : "/login")

  const loginAt = (session.user as { loginAt?: number }).loginAt

  const sessionUser: SessionUser = {
    id:               u.id,
    name:             u.name,
    email:            u.email,
    role:             u.role ?? "MEMBRE",
    associationId:    u.associationId,
    associationSlug:  u.associationSlug,
    loginAt,
    permissions:      resolvePermissions(u.role, (session.user as { permissions?: unknown }).permissions),
  }
  const assocRow = u.associationId
    ? await prisma.association.findUnique({
        where:  { id: u.associationId },
        select: {
          modules: true, subscriptionStatus: true, plan: true, name: true,
          customBrandingEnabled: true, logoUrl: true, memberCardSettings: true,
          sitePublished: true, customDomain: true, customDomainStatus: true,
          subscriptionAmountCents: true, subscriptionGracePeriodEndsAt: true,
        },
      })
    : null

  const modules  = assocRow ? deriveModulesForPlan(assocRow.plan, parseModules(assocRow.modules)) : parseModules(null)
  const publicSiteUrl = assocRow && u.associationSlug
    ? getPublicSiteUrl({
        sitePublished:      assocRow.sitePublished,
        siteModuleEnabled:  modules.site,
        slug:               u.associationSlug,
        customDomain:       assocRow.customDomain,
        customDomainStatus: assocRow.customDomainStatus,
      })
    : null
  const branding = assocRow ? { name: assocRow.name, ...resolveDocumentBranding(assocRow) } : null
  const brandingAllowed = assocRow ? canUseCustomBranding(assocRow) : false
  // Read here for the same reason as in the portal layout: the card is not a module, so it
  // can't ride the modules context, and this row is already being fetched. Only the flag
  // travels — the template and colours are the card's own business, server-side.
  const memberCardEnabled = parseMemberCardSettings(assocRow?.memberCardSettings).enabled

  // Suspended/cancelled accounts only ever render the dedicated standby screen (and,
  // for cancelled ones, the reactivation checkout page reached from it) — enforced by
  // src/proxy.ts, which bounces every other /dashboard/* path back to the standby
  // screen. Skip the sidebar/header chrome entirely so clicking a nav link doesn't just
  // look like a bug that bounces you straight back to where you started.
  if (assocRow?.subscriptionStatus === "SUSPENDED" || assocRow?.subscriptionStatus === "CANCELLED") {
    return (
      <UserProvider user={sessionUser} modules={modules} branding={branding} memberCardEnabled={memberCardEnabled} canUseCustomBranding={brandingAllowed}>
        <TopLoader />
        {children}
      </UserProvider>
    )
  }

  // FORM-113: the handful of accounts with requiresLegalValidation set must confirm
  // Formwise's current legal documents before anything else — outranks every popup below,
  // same reasoning as the SUSPENDED/CANCELLED check above but as an overlay rather than a
  // full replacement, since the account itself isn't locked, just gated until it confirms.
  const pendingPlatformLegal = await pendingPlatformValidations(u.id)
  const showPlatformLegalValidation = pendingPlatformLegal.length > 0

  // Only relevant for a negotiated PricingOffer still billing 0€ with a staff-set
  // deadline to convert (see subscriptionGracePeriodEndsAt's comment in schema.prisma) —
  // same ADMIN/PRESIDENT gate as the standby screen's canEdit, since other roles have no
  // billing action available anyway. Computed before the other two popups below because
  // it outranks both of them (see their own guards against it).
  const canManageBilling = sessionUser.role === "ADMIN" || sessionUser.role === "PRESIDENT"
  // Presence only, not compared against now: the sweep cron that actually enforces this
  // deadline only runs once a day, so gating the modal on "still before the deadline"
  // left a silent window — up to ~24h — between the deadline passing and the next sweep,
  // where she'd see neither this nudge nor the standby screen. Showing it for as long as
  // she isn't SUSPENDED yet (that early-return above already excludes SUSPENDED/CANCELLED)
  // closes that gap; `gracePeriodOverdue` just switches the copy once it's passed.
  const showSubscriptionUpgradeModal = !!(
    canManageBilling
    && assocRow?.subscriptionAmountCents === 0
    && assocRow.subscriptionGracePeriodEndsAt
    && !showPlatformLegalValidation
  )
  const gracePeriodOverdue = showSubscriptionUpgradeModal
    && assocRow!.subscriptionGracePeriodEndsAt!.getTime() <= Date.now()
  const essentialPricing = showSubscriptionUpgradeModal
    ? (await getPricingInfo()).plans.essential
    : null

  return (
    <UserProvider user={sessionUser} modules={modules} branding={branding} memberCardEnabled={memberCardEnabled} canUseCustomBranding={brandingAllowed}>
      <TopLoader />
      <SidebarProvider className="dashboard-canvas dashboard-figma-restyle">
        <AppSidebar />
        <SidebarInset>
          <PastDueBanner />
          <Header user={session.user} showSidebar showSidebarTrigger={false} showBreadcrumb={false} showTour associationSlug={u.associationSlug ?? undefined} publicSiteUrl={publicSiteUrl} className="border-b-0 bg-background" />
          {/* Never alongside the subscription gate below, which outranks it — the help pop-ups
              are plain Dialogs with their own open-delay timers and would otherwise render on
              top of that un-skippable billing block. Sequences Nouveautés, Notícias and FAQ
              pop-ups one at a time (see help-popup-queue.tsx). The fiscal-period popup that
              used to come first here was replaced by the « Premiers pas » panel's exercice step. */}
          <HelpPopupQueue enabled={!showSubscriptionUpgradeModal && !showPlatformLegalValidation} />
          {essentialPricing && <SubscriptionUpgradeModal show={showSubscriptionUpgradeModal} essentialPricing={essentialPricing} overdue={gracePeriodOverdue} />}
          {showPlatformLegalValidation && (
            // assocRow?.name falls back to "" rather than requiring assocRow truthy to
            // render at all — this gate must never fail open just because the association
            // row came back empty (association row missing/renamed mid-session shouldn't
            // ever happen for a staff account past the redirects above, but if it did, the
            // worst outcome should be an association name interpolated as blank, not the
            // pop-up silently not showing).
            <PlatformLegalValidationModal
              show={showPlatformLegalValidation}
              documents={pendingPlatformLegal}
              associationName={assocRow?.name ?? ""}
              userName={sessionUser.name ?? ""}
            />
          )}
          <DashboardMain>{children}</DashboardMain>
        </SidebarInset>
      </SidebarProvider>
    </UserProvider>
  )
}
