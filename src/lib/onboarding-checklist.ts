// Checklist d'onboarding du dashboard (panneau flottant, Président et Admin uniquement).
// Chaque étape se coche toute seule à partir des données de l'association — rien n'est
// coché à la main, donc la checklist ne peut jamais dire "fait" pour une action qui ne l'est pas.

import { prisma } from "@/lib/prisma/client"
import { stripe } from "@/lib/stripe"
import { fetchModules } from "@/lib/auth/require-module"
import type { OnboardingChecklist, OnboardingStep } from "@/lib/onboarding-checklist-shared"

export { ONBOARDING_CHECKLIST_ROLES } from "@/lib/onboarding-checklist-shared"

// Même seuil que la relance FORM-130 (src/app/api/cron/stalled-signup-nudge-sweep) :
// /api/register crée déjà le membre du fondateur, donc "plus de 2" est le premier signe que
// l'association a commencé à importer ses vrais membres — le moment d'activation.
const IMPORTED_MEMBRES_THRESHOLD = 2

// Compte Stripe Connect réellement utilisable (paiements activés), pas seulement créé : un
// onboarding Stripe abandonné en cours de route laisse stripeConnectId rempli sans que
// l'association puisse encaisser quoi que ce soit. Une erreur Stripe compte comme "pas fait"
// plutôt que de faire échouer toute la checklist.
async function stripeChargesEnabled(stripeConnectId: string | null): Promise<boolean> {
  if (!stripeConnectId) return false
  try {
    const account = await stripe.accounts.retrieve(stripeConnectId)
    return account.charges_enabled === true
  } catch {
    return false
  }
}

export async function computeOnboardingChecklist(associationId: string): Promise<OnboardingChecklist | null> {
  const association = await prisma.association.findUnique({
    where:  { id: associationId },
    select: {
      plan: true, customBrandingEnabled: true, logoUrl: true, primaryColor: true,
      stripeConnectId: true, onboardingChecklistDismissedAt: true,
    },
  })
  if (!association) return null

  const dismissed = association.onboardingChecklistDismissedAt != null
  // Masquée : inutile d'interroger Stripe ni de compter quoi que ce soit.
  if (dismissed) return { dismissed, steps: [] }

  // Le branding n'est proposé qu'aux associations qui y ont droit (même règle que
  // parametres-view.tsx), et le formulaire d'adhésion qu'avec le module Cotisations — une
  // étape impossible à réaliser bloquerait la checklist sous 100 % pour toujours.
  const canUseBranding  = association.customBrandingEnabled ?? association.plan === "PRO"
  const modules         = await fetchModules(associationId)
  const hasCotisations  = modules.cotisations

  const [publishedFormCount, membreCount, stripeDone] = await Promise.all([
    hasCotisations ? prisma.membershipForm.count({ where: { associationId, status: "PUBLISHED" } }) : Promise.resolve(0),
    prisma.membre.count({ where: { associationId, deletedAt: null } }),
    stripeChargesEnabled(association.stripeConnectId),
  ])

  const steps: OnboardingStep[] = [
    { key: "account", done: true, href: null },
  ]
  if (canUseBranding) {
    steps.push({
      key:  "branding",
      done: association.logoUrl != null || association.primaryColor != null,
      href: "/dashboard/parametres?tab=general&section=branding",
    })
  }
  if (hasCotisations) {
    steps.push({ key: "membershipForm", done: publishedFormCount > 0, href: "/dashboard/adhesions" })
  }
  steps.push(
    { key: "importMembres", done: membreCount > IMPORTED_MEMBRES_THRESHOLD, href: "/dashboard/membres/import" },
    { key: "stripeConnect", done: stripeDone, href: "/dashboard/parametres?tab=paiements" },
  )

  return { dismissed, steps }
}
