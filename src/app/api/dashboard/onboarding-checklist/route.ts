import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma/client"
import { withAdminAuth } from "@/lib/api-wrapper"
import { computeOnboardingChecklist, ONBOARDING_CHECKLIST_ROLES } from "@/lib/onboarding-checklist"

// État du panneau « Premiers pas » — recalculé à chaque appel à partir des données réelles de
// l'association (voir src/lib/onboarding-checklist.ts). ctx.associationId vient de la session :
// une association ne peut lire ni modifier que son propre panneau.
export const GET = withAdminAuth(async (_req, ctx) => {
  const checklist = await computeOnboardingChecklist(ctx.associationId)
  if (!checklist) return NextResponse.json({ error: "Association introuvable" }, { status: 404 })
  return NextResponse.json(checklist)
}, { roles: ONBOARDING_CHECKLIST_ROLES })

const patchSchema = z.object({
  action: z.enum(["dismiss", "confirmBrandingDefaults"]),
})

// - dismiss : « Masquer », pour toute l'association — réduit le panneau à sa barre « Premiers pas »
//   tant que les 4 étapes de démarrage ne sont pas faites, puis le fait disparaître.
// - confirmBrandingDefaults : l'association garde l'identité visuelle par défaut, ce qui coche
//   l'étape « Personnaliser votre identité visuelle » sans logo ni couleur.
// La confirmation du type de membre par défaut ne passe pas par ici : le panneau crée le type
// « Membre » via POST /api/membre-types, avec ses contrôles habituels.
// Un PATCH sans corps (panneau de la version précédente encore ouvert pendant un déploiement)
// vaut « dismiss », son seul usage d'avant.
export const PATCH = withAdminAuth(async (req, ctx) => {
  const rawBody = await req.text()
  let body: unknown = { action: "dismiss" }
  if (rawBody) {
    try { body = JSON.parse(rawBody) } catch { return NextResponse.json({ error: "Action invalide" }, { status: 400 }) }
  }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: "Action invalide" }, { status: 400 })

  await prisma.association.update({
    where: { id: ctx.associationId },
    data:  parsed.data.action === "dismiss"
      ? { onboardingChecklistDismissedAt: new Date() }
      : { onboardingBrandingDefaultsConfirmedAt: new Date() },
  })
  return NextResponse.json({ ok: true })
}, { roles: ONBOARDING_CHECKLIST_ROLES })
