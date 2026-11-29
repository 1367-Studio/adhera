"use client"

import { useCallback } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

// Rappel non bloquant du panneau « Premiers pas » (étape « Ajouter vos documents légaux ») :
// juste après la publication d'un site ou d'un formulaire public, si l'association n'a encore
// aucun document à faire accepter, un message propose d'en ajouter. La publication est déjà
// faite à ce moment-là — rien n'est empêché, et aucune nouvelle exigence n'est créée.
// Lit /api/legal/required, la même liste que les formulaires publics présentent à l'acceptation.
export function useLegalDocumentsReminder() {
  const t      = useTranslations("dashboard.onboardingChecklist.legalReminder")
  const router = useRouter()

  return useCallback(async () => {
    try {
      const response = await fetch("/api/legal/required")
      if (!response.ok) return
      const { documents } = await response.json() as { documents?: unknown[] }
      if (documents && documents.length > 0) return
      toast.info(t("message"), {
        duration: 10_000,
        action:   { label: t("action"), onClick: () => router.push("/dashboard/documents-association") },
      })
    } catch {
      // Simple rappel : un échec réseau ici ne doit rien gêner après une publication réussie.
    }
  }, [t, router])
}
