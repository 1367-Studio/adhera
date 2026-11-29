"use client"

import { useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { CaretDownIcon, CaretUpIcon, CheckCircleIcon, CircleIcon } from "@phosphor-icons/react/dist/ssr"
import { cn } from "@/lib/utils"
import { useCurrentUser } from "@/lib/user-context"
import { Button } from "@/components/ui/button"
import { ONBOARDING_CHECKLIST_ROLES, type OnboardingChecklist } from "@/lib/onboarding-checklist-shared"

const QUERY_KEY = ["onboarding-checklist"] as const

// "Réduire" ne concerne que ce navigateur (préférence d'affichage) ; "Masquer" est enregistré
// côté serveur pour toute l'association. Le stockage local peut être indisponible (navigation
// privée, cookies bloqués) : le panneau s'ouvre alors simplement déplié.
const COLLAPSED_STORAGE_KEY = "formwise.onboardingChecklist.collapsed"

function readCollapsedPreference(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

function writeCollapsedPreference(collapsed: boolean) {
  try {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0")
  } catch {
    // Préférence non mémorisée : sans conséquence, le panneau reste utilisable.
  }
}

export function OnboardingChecklistPanel() {
  const t           = useTranslations("dashboard.onboardingChecklist")
  const currentUser = useCurrentUser()
  const queryClient = useQueryClient()
  const canSeeChecklist = ONBOARDING_CHECKLIST_ROLES.includes(currentUser.role)

  // Lu dès le premier rendu sans risque d'hydratation divergente : au chargement de la page,
  // le panneau ne rend rien tant que la checklist n'est pas arrivée de l'API, côté serveur
  // comme côté client — l'état "réduit" n'apparaît donc jamais dans le HTML serveur.
  const [collapsed, setCollapsed] = useState(() => typeof window !== "undefined" && readCollapsedPreference())

  const { data: checklist } = useQuery<OnboardingChecklist>({
    queryKey: QUERY_KEY,
    enabled:  canSeeChecklist,
    queryFn:  async () => {
      const response = await fetch("/api/dashboard/onboarding-checklist")
      if (!response.ok) throw new Error("onboarding-checklist")
      return response.json()
    },
  })

  const dismissMutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/dashboard/onboarding-checklist", { method: "PATCH" })
      if (!response.ok) throw new Error("onboarding-checklist-dismiss")
    },
    onSuccess: () => queryClient.setQueryData<OnboardingChecklist>(QUERY_KEY, { dismissed: true, steps: [] }),
    onError:   () => toast.error(t("dismissError")),
  })

  if (!canSeeChecklist || !checklist || checklist.dismissed || checklist.steps.length === 0) return null

  const doneCount       = checklist.steps.filter(step => step.done).length
  const progressPercent = Math.round((doneCount / checklist.steps.length) * 100)
  // Tout est fait : la checklist n'a plus rien à proposer et disparaît d'elle-même.
  if (doneCount === checklist.steps.length) return null

  function toggleCollapsed() {
    setCollapsed(previous => {
      writeCollapsedPreference(!previous)
      return !previous
    })
  }

  const progressBar = (
    <div
      role="progressbar"
      aria-label={t("progressAriaLabel")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progressPercent}
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted-foreground/20"
    >
      <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progressPercent}%` }} />
    </div>
  )

  return (
    <div className="fixed inset-x-4 bottom-4 z-40 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-80">
      {collapsed ? (
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label={t("expand")}
          className="ml-auto flex w-full items-center gap-3 rounded-lg border bg-popover px-4 py-3 text-left shadow-lg transition-colors hover:bg-muted sm:w-64"
        >
          <span className="text-sm font-medium">{t("title")}</span>
          <span className="flex-1">{progressBar}</span>
          <span className="text-xs tabular-nums text-muted-foreground">{t("percent", { percent: progressPercent })}</span>
          <CaretUpIcon className="size-4 text-muted-foreground" />
        </button>
      ) : (
        <section aria-label={t("title")} className="rounded-lg border bg-popover p-4 shadow-lg">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium">{t("title")}</h2>
            <Button variant="ghost" size="icon-sm" onClick={toggleCollapsed} aria-label={t("collapse")}>
              <CaretDownIcon />
            </Button>
          </div>

          <div className="mt-2 space-y-1.5">
            {progressBar}
            <p className="text-xs text-muted-foreground">{t("progress", { percent: progressPercent })}</p>
          </div>

          <ul className="mt-3 space-y-1">
            {checklist.steps.map(step => {
              const stepContent = (
                <>
                  {step.done
                    ? <CheckCircleIcon weight="fill" className="mt-0.5 size-4 shrink-0 text-primary" />
                    : <CircleIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
                  <span className="min-w-0">
                    <span className={cn("block text-sm font-medium", step.done && "text-muted-foreground")}>
                      {t(`steps.${step.key}.title`)}
                    </span>
                    {!step.done && (
                      <span className="block text-xs text-muted-foreground">{t(`steps.${step.key}.description`)}</span>
                    )}
                  </span>
                </>
              )
              return (
                <li key={step.key}>
                  {step.done || !step.href ? (
                    <div className="flex gap-2.5 px-2 py-1.5">{stepContent}</div>
                  ) : (
                    <Link href={step.href} className="flex gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-muted">
                      {stepContent}
                    </Link>
                  )}
                </li>
              )
            })}
          </ul>

          <div className="mt-2 flex justify-end">
            <Button
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              loading={dismissMutation.isPending}
              onClick={() => dismissMutation.mutate()}
            >
              {t("dismiss")}
            </Button>
          </div>
        </section>
      )}
    </div>
  )
}
