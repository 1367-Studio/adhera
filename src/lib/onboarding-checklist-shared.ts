// Types et rôles du panneau « Premiers pas », partagés entre l'API et le panneau client —
// séparés de src/lib/onboarding-checklist.ts, qui importe Prisma (serveur uniquement).

export const ONBOARDING_CHECKLIST_ROLES: readonly string[] = ["PRESIDENT", "ADMIN"]

export type OnboardingSectionKey = "start" | "optional" | "advanced"

export type OnboardingStepKey =
  // 1. Démarrer avec Formwise — les seules étapes comptées dans la progression
  | "branding" | "membreTypes" | "adhesions" | "firstMembres"
  // 2. Facultatif · Selon vos besoins
  | "exercice" | "legalDocuments" | "memberCard" | "donationForm" | "site" | "team"
  // 3. Facultatif ++ · Configuration avancée
  | "customDomain" | "boutique" | "ia"

// Une action est soit un lien vers l'écran existant qui réalise l'étape, soit une confirmation
// explicite d'un réglage par défaut (la seule façon de cocher une étape sans rien configurer).
// Ouvrir un lien ne coche jamais rien : seule la donnée enregistrée ensuite compte.
export type OnboardingConfirmKey = "brandingDefaults" | "defaultMembreType"

export type OnboardingAction =
  | { key: string; kind: "link"; href: string }
  | { key: string; kind: "confirm"; confirm: OnboardingConfirmKey }

export type OnboardingStep = {
  key:     OnboardingStepKey
  done:    boolean
  actions: OnboardingAction[]
}

export type OnboardingSection = {
  key:   OnboardingSectionKey
  steps: OnboardingStep[]
}

export type OnboardingChecklist = {
  dismissed: boolean
  sections:  OnboardingSection[]
  // Progression des seules étapes de « Démarrer avec Formwise » — les facultatives n'y entrent pas.
  startDone:  number
  startTotal: number
}

// Corps du PATCH /api/dashboard/onboarding-checklist. Sans corps (ancien panneau encore ouvert
// pendant un déploiement), le PATCH vaut "dismiss".
export type OnboardingChecklistPatch = { action: "dismiss" | "confirmBrandingDefaults" }
