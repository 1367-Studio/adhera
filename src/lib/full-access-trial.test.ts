import { describe, expect, it, vi } from "vitest"

// fullAccessTrialFields est de la logique pure, mais le fichier importe aussi Prisma et le
// cache du site public (utilisés par endFullAccessTrial) : on les neutralise pour rester un
// test unitaire sans base de données, comme le reste de la suite.
vi.mock("@/lib/prisma/client", () => ({ prisma: {} }))
vi.mock("@/lib/association/revalidate-site", () => ({ revalidatePublicSiteFor: vi.fn() }))

const { fullAccessTrialFields } = await import("@/lib/full-access-trial")
const { DEFAULT_MODULES } = await import("@/lib/modules")

describe("fullAccessTrialFields", () => {
  const trialEndsAt = new Date("2026-12-14T12:00:00Z")
  const fields      = fullAccessTrialFields(trialEndsAt)

  it("ouvre chaque module connu, y compris ceux désactivés par défaut", () => {
    expect(Object.keys(fields.modules).sort()).toEqual(Object.keys(DEFAULT_MODULES).sort())
    expect(Object.values(fields.modules).every(enabled => enabled === true)).toBe(true)
  })

  it("ouvre la personnalisation et garde la date de fin de l'essai", () => {
    expect(fields.customBrandingEnabled).toBe(true)
    expect(fields.fullAccessTrialEndsAt).toBe(trialEndsAt)
  })
})
