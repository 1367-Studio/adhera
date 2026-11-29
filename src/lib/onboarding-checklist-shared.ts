// Types et rôles de la checklist d'onboarding, partagés entre l'API et le panneau client —
// séparés de src/lib/onboarding-checklist.ts, qui importe Prisma et Stripe (serveur uniquement).

export const ONBOARDING_CHECKLIST_ROLES: readonly string[] = ["PRESIDENT", "ADMIN"]

export type OnboardingStepKey = "account" | "branding" | "membershipForm" | "importMembres" | "stripeConnect"

export type OnboardingStep = {
  key:  OnboardingStepKey
  done: boolean
  // Page où l'admin réalise l'étape — absent pour "account", toujours fait.
  href: string | null
}

export type OnboardingChecklist = {
  dismissed: boolean
  steps:     OnboardingStep[]
}
