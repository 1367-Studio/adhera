import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma/client"
import { endFullAccessTrial } from "@/lib/full-access-trial"
import { reportError } from "@/lib/monitoring"

// Filet de sécurité de l'essai "tout inclus" (src/lib/full-access-trial.ts). Le webhook Stripe
// le referme dès que l'abonnement quitte l'essai ; ce cron rattrape tout le reste : une
// résiliation faite depuis l'app (/api/billing/cancel), un événement Stripe perdu ou en retard,
// ou une date de fin dépassée alors que le statut est encore TRIAL.
// Vercel Cron appelle toujours en GET — ce handler doit rester exporté en GET, sinon le cron
// répond 405 à chaque passage (POST gardé pour les tests manuels en curl).
async function handler(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    console.error("[cron/full-access-trial-sweep] CRON_SECRET is not configured — refusing to run")
    return NextResponse.json({ error: "Server misconfigured" }, { status: 500 })
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const finishedTrials = await prisma.association.findMany({
    where: {
      fullAccessTrialEndsAt: { not: null },
      OR: [
        { subscriptionStatus: { not: "TRIAL" } },
        { fullAccessTrialEndsAt: { lte: new Date() } },
      ],
    },
    select: { id: true },
  })

  let closed = 0
  for (const association of finishedTrials) {
    try {
      if (await endFullAccessTrial(association.id)) closed++
    } catch (err) {
      reportError(err, { area: "cron", action: "full-access-trial-sweep", extra: { associationId: association.id } })
    }
  }

  return NextResponse.json({ checked: finishedTrials.length, closed })
}

export const GET = handler
export const POST = handler
