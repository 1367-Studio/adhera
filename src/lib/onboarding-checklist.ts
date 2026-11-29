// Panneau « Premiers pas » du tableau de bord (Président et Admin uniquement), en trois sections.
// Chaque étape se coche à partir des données réellement enregistrées de l'association, ou d'une
// confirmation explicite pour un réglage par défaut — ouvrir un écran ne coche jamais rien.
// Tout est recalculé à chaque appel : la progression reflète aussi ce que les associations
// existantes avaient déjà fait avant l'arrivée du panneau.

import { prisma } from "@/lib/prisma/client"
import { fetchModules } from "@/lib/auth/require-module"
import { parseMemberCardSettings } from "@/lib/member-card/settings"
import type {
  OnboardingAction, OnboardingChecklist, OnboardingSection, OnboardingStep,
} from "@/lib/onboarding-checklist-shared"

export { ONBOARDING_CHECKLIST_ROLES } from "@/lib/onboarding-checklist-shared"

// Rôles qui comptent comme « équipe » pour l'étape « Inviter votre équipe » — un adhérent
// avec un compte portail (MEMBRE) n'est pas un accès à la gestion.
const STAFF_ROLES = ["ADMIN", "PRESIDENT", "TRESORIER", "SECRETAIRE", "EQUIPE"] as const

// Chaque lien ouvre l'écran existant qui réalise l'étape. ?section= ouvre directement la bonne
// section de l'accordéon de Paramètres → Général (voir parametres-view.tsx).
const settingsSection = (section: string) => `/dashboard/parametres?tab=general&section=${section}`

const link = (key: string, href: string): OnboardingAction => ({ key, kind: "link", href })

export async function computeOnboardingChecklist(associationId: string): Promise<OnboardingChecklist | null> {
  const association = await prisma.association.findUnique({
    where:  { id: associationId },
    select: {
      plan: true, customBrandingEnabled: true, logoUrl: true, primaryColor: true,
      cotisationDefaultAmount: true, memberCardSettings: true, sitePublished: true,
      customDomainStatus: true, shippingAddress: true, aiProvider: true,
      onboardingChecklistDismissedAt: true, onboardingBrandingDefaultsConfirmedAt: true,
    },
  })
  if (!association) return null

  // « Masquer » ne retire le panneau qu'une fois les 4 étapes de démarrage terminées ; avant,
  // il reste réduit à sa barre « Premiers pas » (voir onboarding-checklist.tsx). Les étapes
  // sont donc toujours calculées, masqué ou non.
  const dismissed = association.onboardingChecklistDismissedAt != null

  const modules = await fetchModules(associationId)

  // Le membre créé avec le compte (le fondateur, lié au premier compte de gestion) ne compte
  // pas comme « premier membre ajouté » : seule une fiche ajoutée ensuite — import, création
  // manuelle ou inscription en ligne — coche l'étape.
  const founder = await prisma.user.findFirst({
    where:   { associationId, role: { in: [...STAFF_ROLES] } },
    orderBy: { createdAt: "asc" },
    select:  { id: true },
  })

  const [
    membreTypeCount, publishedMembershipFormCount, addedMembreCount, exerciceCount,
    legalDocumentCount, publishedDonationFormCount, staffCount, activeProductCount, shippableVariantCount,
  ] = await Promise.all([
    prisma.membreType.count({ where: { associationId } }),
    modules.cotisations
      ? prisma.membershipForm.count({ where: { associationId, status: "PUBLISHED" } })
      : Promise.resolve(0),
    prisma.membre.count({
      where: {
        associationId,
        deletedAt: null,
        // `userId: { not }` exclurait aussi les fiches sans compte (NULL en SQL) — d'où le OR.
        ...(founder ? { OR: [{ userId: null }, { userId: { not: founder.id } }] } : {}),
      },
    }),
    modules.finances ? prisma.exerciceComptable.count({ where: { associationId } }) : Promise.resolve(0),
    prisma.associationDocument.count({ where: { associationId, deletedAt: null, requiresAcceptance: true } }),
    modules.dons ? prisma.donationForm.count({ where: { associationId, status: "PUBLISHED" } }) : Promise.resolve(0),
    prisma.user.count({ where: { associationId, active: true, deletedAt: null, role: { in: [...STAFF_ROLES] } } }),
    modules.boutique ? prisma.boutiqueProduit.count({ where: { associationId, status: "ACTIVE" } }) : Promise.resolve(0),
    modules.boutique
      ? prisma.boutiqueVariante.count({ where: { shippable: true, produit: { associationId, status: { not: "ARCHIVED" } } } })
      : Promise.resolve(0),
  ])

  // Même règle que Paramètres → Général : la personnalisation n'est ouverte qu'au plan Pro,
  // à un accord du backoffice, ou pendant l'essai tout inclus (src/lib/full-access-trial.ts).
  const canUseBranding = association.customBrandingEnabled ?? association.plan === "PRO"

  // ── 1. Démarrer avec Formwise ─────────────────────────────────────────────────────────────
  const startSteps: OnboardingStep[] = [
    {
      key:  "branding",
      done: association.logoUrl != null || association.primaryColor != null
        || association.onboardingBrandingDefaultsConfirmedAt != null,
      actions: [
        ...(canUseBranding ? [link("customize", settingsSection("branding"))] : []),
        { key: "keepDefaults", kind: "confirm", confirm: "brandingDefaults" },
      ],
    },
    {
      // Formwise ne crée aucun type à l'inscription : « confirmer le type par défaut » crée le
      // type « Membre » via l'API existante des types de membres.
      key:  "membreTypes",
      done: membreTypeCount > 0,
      actions: [
        link("configure", settingsSection("membreTypes")),
        { key: "useDefault", kind: "confirm", confirm: "defaultMembreType" },
      ],
    },
  ]
  if (modules.cotisations) {
    startSteps.push({
      // L'une ou l'autre action suffit. Un montant par défaut vide (null — Paramètres enregistre
      // 0 € comme vide) ne vaut pas adhésion gratuite ; une adhésion gratuite passe par un
      // formulaire publié avec un tarif gratuit, la règle existante du produit.
      key:  "adhesions",
      done: (association.cotisationDefaultAmount != null && Number(association.cotisationDefaultAmount) > 0)
        || publishedMembershipFormCount > 0,
      actions: [
        link("defaultCotisation", settingsSection("cotisationDefaults")),
        link("membershipForm", "/dashboard/adhesions"),
      ],
    })
  }
  startSteps.push({
    key:  "firstMembres",
    done: addedMembreCount > 0,
    actions: [
      link("import", "/dashboard/membres/import"),
      link("add", "/dashboard/membres?nouveau=1"),
    ],
  })

  // ── 2. Facultatif · Selon vos besoins ─────────────────────────────────────────────────────
  const optionalSteps: OnboardingStep[] = []
  if (modules.finances) {
    optionalSteps.push({ key: "exercice", done: exerciceCount > 0, actions: [link("open", "/dashboard/finances/exercices")] })
  }
  optionalSteps.push({ key: "legalDocuments", done: legalDocumentCount > 0, actions: [link("open", "/dashboard/documents-association")] })
  if (modules.cotisations) {
    optionalSteps.push({
      key:  "memberCard",
      done: parseMemberCardSettings(association.memberCardSettings).enabled,
      actions: [link("open", settingsSection("memberCard"))],
    })
  }
  if (modules.dons) {
    optionalSteps.push({ key: "donationForm", done: publishedDonationFormCount > 0, actions: [link("open", "/dashboard/dons")] })
  }
  if (modules.site) {
    optionalSteps.push({ key: "site", done: association.sitePublished, actions: [link("open", "/dashboard/site")] })
  }
  optionalSteps.push({ key: "team", done: staffCount > 1, actions: [link("open", "/dashboard/parametres?tab=equipe")] })

  // ── 3. Facultatif ++ · Configuration avancée ──────────────────────────────────────────────
  const advancedSteps: OnboardingStep[] = []
  if (modules.site && association.sitePublished) {
    advancedSteps.push({
      key:  "customDomain",
      done: association.customDomainStatus === "VERIFIED",
      actions: [link("open", settingsSection("customDomain"))],
    })
  }
  if (modules.boutique) {
    // L'adresse d'expédition n'est demandée que si au moins un article est livrable — sans
    // livraison, un produit en vente suffit.
    const needsShippingAddress = shippableVariantCount > 0
    advancedSteps.push({
      key:  "boutique",
      done: activeProductCount > 0 && (!needsShippingAddress || association.shippingAddress != null),
      actions: [
        link("open", "/dashboard/boutique"),
        ...(needsShippingAddress ? [link("shippingAddress", settingsSection("shipping"))] : []),
      ],
    })
  }
  if (modules.ia) {
    advancedSteps.push({ key: "ia", done: association.aiProvider != null, actions: [link("open", "/dashboard/parametres?tab=integrations")] })
  }

  const sections: OnboardingSection[] = [
    { key: "start",    steps: startSteps },
    { key: "optional", steps: optionalSteps },
    { key: "advanced", steps: advancedSteps },
  ].filter(section => section.steps.length > 0) as OnboardingSection[]

  return {
    dismissed,
    sections,
    startDone:  startSteps.filter(step => step.done).length,
    startTotal: startSteps.length,
  }
}
