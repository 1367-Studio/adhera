import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma/client"
import { withAdminAuth } from "@/lib/api-wrapper"
import { computeOnboardingChecklist, ONBOARDING_CHECKLIST_ROLES } from "@/lib/onboarding-checklist"

// État de la checklist d'onboarding du dashboard — chaque étape est recalculée à partir des
// données réelles de l'association à chaque appel (voir src/lib/onboarding-checklist.ts).
export const GET = withAdminAuth(async (_req, ctx) => {
  const checklist = await computeOnboardingChecklist(ctx.associationId)
  if (!checklist) return NextResponse.json({ error: "Association introuvable" }, { status: 404 })
  return NextResponse.json(checklist)
}, { roles: ONBOARDING_CHECKLIST_ROLES })

// "Masquer" — cache la checklist pour toute l'association, pas seulement pour cet utilisateur.
export const PATCH = withAdminAuth(async (_req, ctx) => {
  await prisma.association.update({
    where: { id: ctx.associationId },
    data:  { onboardingChecklistDismissedAt: new Date() },
  })
  return NextResponse.json({ ok: true })
}, { roles: ONBOARDING_CHECKLIST_ROLES })
