"use client"

import { useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { CaretDownIcon, CaretRightIcon, CaretUpIcon, CheckCircleIcon, CircleIcon } from "@phosphor-icons/react/dist/ssr"
import { cn } from "@/lib/utils"
import { useCurrentUser } from "@/lib/user-context"
import { Button } from "@/components/ui/button"
import {
  ONBOARDING_CHECKLIST_ROLES,
  type OnboardingChecklist, type OnboardingChecklistPatch, type OnboardingConfirmKey,
  type OnboardingSection, type OnboardingStep,
} from "@/lib/onboarding-checklist-shared"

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

async function patchChecklist(body: OnboardingChecklistPatch) {
  const response = await fetch("/api/dashboard/onboarding-checklist", {
    method:  "PATCH",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(body),
  })
  if (!response.ok) throw new Error("onboarding-checklist-patch")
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
  // « Masquer » avant la fin des 4 étapes de démarrage ne fait pas disparaître le panneau : il
  // reste réduit à sa barre « Premiers pas » (flèche vers le haut), que l'on peut rouvrir.
  const [reopenedAfterDismiss, setReopenedAfterDismiss] = useState(false)
  // Les sections facultatives s'ouvrent à la demande pour garder le panneau court ; elles
  // restent accessibles à tout moment, y compris une fois la configuration terminée.
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({ start: true })

  // Recalculé à chaque arrivée sur le tableau de bord (montage) et au retour sur l'onglet :
  // une étape faite ailleurs se coche sans recharger la page.
  const { data: checklist } = useQuery<OnboardingChecklist>({
    queryKey:       QUERY_KEY,
    enabled:        canSeeChecklist,
    refetchOnMount: "always",
    queryFn:        async () => {
      const response = await fetch("/api/dashboard/onboarding-checklist")
      if (!response.ok) throw new Error("onboarding-checklist")
      return response.json()
    },
  })

  const dismissMutation = useMutation({
    mutationFn: () => patchChecklist({ action: "dismiss" }),
    onSuccess:  () => {
      setReopenedAfterDismiss(false)
      queryClient.setQueryData<OnboardingChecklist>(QUERY_KEY, previous => previous ? { ...previous, dismissed: true } : previous)
    },
    onError:    () => toast.error(t("dismissError")),
  })

  const confirmMutation = useMutation({
    mutationFn: async (confirm: OnboardingConfirmKey) => {
      if (confirm === "brandingDefaults") return patchChecklist({ action: "confirmBrandingDefaults" })
      // Le type par défaut passe par l'API existante des types de membres (validation, droits,
      // journal d'activité) plutôt que par un raccourci propre au panneau.
      const response = await fetch("/api/membre-types", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ name: t("defaultMembreTypeName"), color: "gray" }),
      })
      if (!response.ok) throw new Error("default-membre-type")
    },
    onSuccess: (_result, confirm) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      if (confirm === "defaultMembreType") queryClient.invalidateQueries({ queryKey: ["membre-types"] })
    },
    onError: () => toast.error(t("confirmError")),
  })

  if (!canSeeChecklist || !checklist || checklist.sections.length === 0) return null

  const startComplete   = checklist.startDone === checklist.startTotal
  // Masqué ET les 4 étapes faites : plus rien à rappeler, le panneau disparaît vraiment.
  if (checklist.dismissed && startComplete) return null
  const dismissedButIncomplete = checklist.dismissed && !startComplete
  const isCollapsed = dismissedButIncomplete ? !reopenedAfterDismiss : collapsed
  const progressPercent = checklist.startTotal > 0 ? Math.round((checklist.startDone / checklist.startTotal) * 100) : 100
  const progressLabel   = startComplete
    ? t("complete")
    : t("progress", { done: checklist.startDone, total: checklist.startTotal })

  function toggleCollapsed() {
    if (dismissedButIncomplete) {
      setReopenedAfterDismiss(previous => !previous)
      return
    }
    setCollapsed(previous => {
      writeCollapsedPreference(!previous)
      return !previous
    })
  }

  function toggleSection(sectionKey: string) {
    setOpenSections(previous => ({ ...previous, [sectionKey]: !previous[sectionKey] }))
  }

  const progressBar = (
    <div
      role="progressbar"
      aria-label={t("progressAriaLabel")}
      aria-valuemin={0}
      aria-valuemax={checklist.startTotal}
      aria-valuenow={checklist.startDone}
      aria-valuetext={progressLabel}
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted-foreground/20"
    >
      <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progressPercent}%` }} />
    </div>
  )

  function renderStep(step: OnboardingStep) {
    const title       = t(`steps.${step.key}.title`)
    const description = t.has(`steps.${step.key}.description`) ? t(`steps.${step.key}.description`) : null
    // Une confirmation n'a plus de sens une fois l'étape faite ; les liens restent ouverts.
    const visibleActions = step.actions.filter(action => action.kind === "link" || !step.done)
    const stepIcon = step.done
      ? <CheckCircleIcon weight="fill" aria-label={t("stepDone")} className="mt-0.5 size-4 shrink-0 text-primary" />
      : <CircleIcon aria-label={t("stepTodo")} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />

    // Étape à un seul lien : toute la ligne mène à l'écran correspondant.
    if (visibleActions.length === 1 && visibleActions[0].kind === "link" && visibleActions[0].key === "open") {
      return (
        <Link href={visibleActions[0].href} className="flex gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-muted">
          {stepIcon}
          <span className="min-w-0">
            <span className={cn("block text-sm font-medium", step.done && "text-muted-foreground")}>{title}</span>
            {description && !step.done && <span className="block text-xs text-muted-foreground">{description}</span>}
          </span>
        </Link>
      )
    }

    return (
      <div className="flex gap-2.5 px-2 py-1.5">
        {stepIcon}
        <div className="min-w-0 space-y-1">
          <span className={cn("block text-sm font-medium", step.done && "text-muted-foreground")}>{title}</span>
          {description && !step.done && <span className="block text-xs text-muted-foreground">{description}</span>}
          {visibleActions.length > 0 && (
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {visibleActions.map(action => action.kind === "link" ? (
                <Link key={action.key} href={action.href} className="text-xs font-medium text-primary hover:underline">
                  {t(`steps.${step.key}.actions.${action.key}`)}
                </Link>
              ) : (
                <button
                  key={action.key}
                  type="button"
                  disabled={confirmMutation.isPending}
                  onClick={() => confirmMutation.mutate(action.confirm)}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline disabled:opacity-50"
                >
                  {t(`steps.${step.key}.actions.${action.key}`)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  function renderSection(section: OnboardingSection) {
    const isOpen = openSections[section.key] ?? false
    const SectionCaret = isOpen ? CaretDownIcon : CaretRightIcon
    return (
      <div key={section.key} className="space-y-1">
        <button
          type="button"
          onClick={() => toggleSection(section.key)}
          aria-expanded={isOpen}
          className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <SectionCaret className="size-3.5 shrink-0" />
          {t(`sections.${section.key}`)}
        </button>
        {isOpen && (
          <ul className="space-y-0.5">
            {section.steps.map(step => <li key={step.key}>{renderStep(step)}</li>)}
          </ul>
        )}
      </div>
    )
  }

  // Rendu directement dans <body> : le <main> du tableau de bord garde un transform et un filter
  // après son animation d'apparition (animate-in fade-in), ce qui fait de lui la référence d'un
  // élément `fixed` — le panneau défilait alors avec la page au lieu de rester en bas de l'écran.
  return createPortal(
    <div className="fixed inset-x-4 bottom-4 z-40 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-80">
      {isCollapsed ? (
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label={t("expand")}
          className="ml-auto flex w-full items-center gap-3 rounded-lg border bg-popover px-4 py-3 text-left shadow-lg transition-colors hover:bg-muted sm:w-64"
        >
          <span className="text-sm font-medium">{t("title")}</span>
          <span className="flex-1">{progressBar}</span>
          <span className="text-xs tabular-nums text-muted-foreground">
            {startComplete ? t("compactComplete") : t("compactProgress", { done: checklist.startDone, total: checklist.startTotal })}
          </span>
          <CaretUpIcon className="size-4 text-muted-foreground" />
        </button>
      ) : (
        <section aria-label={t("title")} className="flex max-h-[calc(100vh-7rem)] flex-col rounded-lg border bg-popover shadow-lg">
          <div className="space-y-2 p-4 pb-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium">{t("title")}</h2>
              <Button variant="ghost" size="icon-sm" onClick={toggleCollapsed} aria-label={t("collapse")}>
                <CaretDownIcon />
              </Button>
            </div>
            {progressBar}
            <p className="text-xs text-muted-foreground">{progressLabel}</p>
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2">
            {checklist.sections.map(renderSection)}
          </div>

          <div className="flex justify-end p-2 pt-1">
            <Button
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              loading={dismissMutation.isPending}
              // Déjà masqué (4 étapes pas encore faites) : rien à enregistrer, on revient à la barre.
              onClick={() => dismissedButIncomplete ? setReopenedAfterDismiss(false) : dismissMutation.mutate()}
            >
              {t("dismiss")}
            </Button>
          </div>
        </section>
      )}
    </div>,
    document.body,
  )
}
