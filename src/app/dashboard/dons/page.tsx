"use client"

import { Suspense, useState, useRef, useEffect } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { format } from "date-fns"
import { fr } from "date-fns/locale"
import {
  DownloadSimpleIcon, HandshakeIcon, UsersIcon, TrendUpIcon, PlusIcon,
  FileTextIcon, ReceiptIcon, NotePencilIcon, CopyIcon, ArchiveIcon,
  CloudArrowUpIcon, CloudArrowDownIcon, TrashIcon, LinkIcon, FunnelXIcon, InfoIcon, GearIcon,
} from "@phosphor-icons/react/dist/ssr";
import { useCurrentUser, useHasAccess, useModules, useIsAdministrator } from "@/lib/user-context"
import { useSiteConfig } from "@/hooks/use-site-config"
import { useActionsTodoHighlight } from "@/hooks/use-actions-todo-highlight"
import { publishConfirmDescription } from "@/lib/dons/publish-confirm-description"
import type { DonationFormPlacement } from "@/lib/dons/site-section-picks"
import { SECTION_LABELS } from "@/types/site-config"
import { PageHeader } from "@/components/ui/page-header"
import { DataTable, type Column } from "@/components/ui/data-table"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Modal } from "@/components/ui/modal"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { RowActions } from "@/components/ui/row-actions"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SearchInput } from "@/components/ui/search-input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { BASE_PATH } from "@/lib/env"
import { DonShareCard } from "@/components/dons/don-share-card"
import { StatTile } from "@/components/dashboard/widgets/stat-tile"
import { formatPeriodLabel } from "@/lib/finance/period-label"
import { AddManualDonModal } from "@/components/dons/add-manual-don-modal"
import { DonResponsableModal } from "@/components/dons/don-responsable-modal"
import { useLegalDocumentsReminder } from "@/hooks/use-legal-documents-reminder"

type DonationForm = DonationFormPlacement & {
  imageUrl:    string | null
  totalAmount: number
  _count:      { dons: number; subscriptions: number }
}

type CustomFieldType = "TEXT" | "NUMBER" | "SELECT" | "RADIO" | "CHECKBOX_MULTI"
type CustomField = { id: string; type: CustomFieldType; label: string; options: string[] | null }

// Formats a Don.answers value for display — same convention as formatFieldAnswer() in
// dashboard/evenements/[id]/presences/page.tsx (no BOOLEAN/DATE/FILE here, donation custom
// fields don't have those types).
function formatFieldAnswer(value: string | string[]): string {
  return Array.isArray(value) ? value.join(", ") : value
}

type Don = {
  id:            string
  donorType:     "INDIVIDUAL" | "COMPANY"
  firstName:     string
  lastName:      string
  companyName:   string | null
  email:         string
  amount:        string
  message:       string | null
  anonymous:     boolean
  paidAt:        string | null
  receiptNumber: string | null
  receiptMode:   "NONE" | "FULL" | "PARTIAL" | null
  deductibleAmount: string | null
  paymentMethod: "STRIPE" | "ESPECES" | "CHEQUE" | "VIREMENT" | "AUTRE" | null
  answers:       Record<string, string | string[]> | null
  donationForm:  { id: string; title: string; customFields: CustomField[] } | null
  membreId:      string | null
  // Set only for a don embarqué on a MembershipForm signup — see membershipAddonTier include
  // in /api/dons. Lets the pending table point back at the member, who also has an
  // independent Cotisation waiting on its own encaissement for the same physical payment.
  membershipAddonTier: { label: string } | null
  // Set only for a don embarqué on an event ticket type (Don.evenementTicketTypeId).
  evenementTicketType: { evenement: { id: string; title: string } } | null
  // Set only for a don triggered by the post-registration donation prompt on an event
  // (Don.evenementId) — a different flow from evenementTicketType above, but the same
  // "came from an event" origin from an admin's point of view.
  evenement: { id: string; title: string } | null
  // Set only on a Don created through the "add manual donation" form — see
  // Don.createdByUserId. Takes priority over every other origin branch below in donOrigin().
  createdBy: { name: string | null; email: string } | null
}

type DonsResult = {
  data:        Don[]
  total:       number
  page:        number
  limit:       number
  totalPages:  number
  totalAmount: number
  totalCount:  number
  // Only meaningful while viewing the current year — see resolveCurrentPeriod.
  period:      { kind: "exercice" | "calendar"; startYear: number; endYear: number }
}

// Donor/e-mail search only reaches the database from this many characters on — 1–2 letters
// match almost every row anyway. Same threshold as /api/dons (MIN_SEARCH_LENGTH there).
const MIN_SEARCH_LENGTH = 3

function searchTermToApply(searchInput: string): string {
  const trimmedSearch = searchInput.trim()
  return trimmedSearch.length >= MIN_SEARCH_LENGTH ? trimmedSearch : ""
}

const currentYear = new Date().getFullYear()
const yearOptions = Array.from({ length: 5 }, (_, i) => currentYear - i)
const PAGE_SIZE   = 25

type Tab =  "dons" | "formulaires" | "recus"

export default function DonsPage() {
  return (
    <Suspense fallback={null}>
      <DonsPageInner />
    </Suspense>
  )
}

function DonsPageInner() {
  const router       = useRouter()
  const qc           = useQueryClient()
  const searchParams = useSearchParams()
  const t            = useTranslations("donationForms")
  const tCommon      = useTranslations("common")
  const user         = useCurrentUser()
  const modules      = useModules()
  // FORM-34: a Dons reader browses forms, donations and receipts (and downloads receipts) but
  // cannot create, duplicate, publish, archive or delete a form, nor cash a pending donation.
  const canEditDons  = useHasAccess("dons", "edit")
  const isAdministrator = useIsAdministrator()

  // Same "read origin at click time" reasoning as the copy-link button on the form's own
  // detail page — no need for the SSR-safe useSyncExternalStore dance DonShareCard uses,
  // since this action never displays the URL, only copies it.
  async function handleCopyFormLink(f: Pick<DonationForm, "slug">) {
    if (!user.associationSlug) return
    const url = `${window.location.origin}${BASE_PATH}/${user.associationSlug}/dons/${f.slug}`
    try {
      await navigator.clipboard.writeText(url)
      toast.success(t("detail.toasts.linkCopied"))
    } catch {
      toast.error(t("detail.toasts.linkCopyError"))
    }
  }

  // "dons" (the first tab) unless the URL names another one — also covers notification and
  // e-mail links that carry a donId but predate tab=dons (see notify.ts).
  const initialTab = (searchParams.get("tab") as Tab) ?? "dons"
  const [tab, setTab] = useState<Tab>(["dons","formulaires",  "recus"].includes(initialTab) ? initialTab : "dons")

  // Hydrated once from the URL so a refresh or a shared link keeps the "dons" tab's filters
  // (search/year/origin/page) instead of silently resetting them — mirrors how `tab` itself
  // already survives a refresh via the same searchParams.
  const initialPage   = parseInt(searchParams.get("page") ?? "") || 1
  const initialSearch = searchParams.get("search") ?? ""
  const initialYear   = parseInt(searchParams.get("year") ?? "") || currentYear
  const initialOrigin = searchParams.get("origin") ?? "all"

  const [page, setPage]               = useState(initialPage)
  const [searchInput, setSearchInput] = useState(initialSearch)
  const [search, setSearch]           = useState(initialSearch)
  const [yearFilter, setYearFilter]   = useState<number>(initialYear)
  const [originFilter, setOriginFilter] = useState<string>(initialOrigin)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Keeps the URL in sync with the "dons" tab's filters (read back by the initial* values
  // above) — omits any value still at its default so the URL stays clean for the common
  // case of no filters applied. Deliberately doesn't depend on `searchParams` itself
  // (only reads it), which would otherwise re-run this on every router.replace it triggers.
  useEffect(() => {
    if (tab !== "dons") return
    const params = new URLSearchParams(searchParams.toString())
    params.set("tab", "dons")
    if (search) params.set("search", search); else params.delete("search")
    if (yearFilter !== currentYear) params.set("year", String(yearFilter)); else params.delete("year")
    if (originFilter !== "all") params.set("origin", originFilter); else params.delete("origin")
    if (page !== 1) params.set("page", String(page)); else params.delete("page")
    router.replace(`/dashboard/dons?${params}`, { scroll: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, search, yearFilter, originFilter, page])

  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current) }, [])

  function handleSearch(val: string) {
    setSearchInput(val)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => { setSearch(val); setPage(1) }, 300)
  }

  // ─── Formulaires ────────────────────────────────────────────────────────
  const [newFormOpen, setNewFormOpen]   = useState(false)
  const [manualDonOpen, setManualDonOpen] = useState(false)
  const [responsableOpen, setResponsableOpen] = useState(false)
  const [newFormTitle, setNewFormTitle] = useState("")
  const [deleteTarget, setDeleteTarget] = useState<DonationForm | null>(null)
  const [publishTarget, setPublishTarget] = useState<{ form: DonationForm; action: "publish" | "unpublish" } | null>(null)
  // "deleteBlocked": Supprimer on a form that has received donations, which can only be archived.
  const [archiveTarget, setArchiveTarget] = useState<{ form: DonationForm; reason: "archive" | "deleteBlocked" } | null>(null)
  const [deleteBlockedTarget, setDeleteBlockedTarget] = useState<DonationForm | null>(null)

  const { data: forms = [], isLoading: loadingForms } = useQuery<DonationForm[]>({
    queryKey:  ["donation-forms"],
    queryFn:   () => fetch("/api/donation-forms").then(r => r.json()),
    enabled:   tab === "formulaires",
    staleTime: 0,
  })

  // Section titles for the publish confirmation.
  const { data: siteConfigData } = useSiteConfig()

  const createFormMutation = useMutation({
    mutationFn: async (title: string) => {
      const res = await fetch("/api/donation-forms", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ title }),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? t("formsView.toasts.createError"))
      return res.json() as Promise<DonationForm>
    },
    onSuccess: (form) => {
      qc.invalidateQueries({ queryKey: ["donation-forms"] })
      toast.success(t("formsView.toasts.created"))
      setNewFormOpen(false)
      setNewFormTitle("")
      router.push(`/dashboard/dons/${form.id}`)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : t("formsView.toasts.createError")),
  })

  const remindLegalDocuments = useLegalDocumentsReminder()
  const publishMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "publish" | "unpublish" | "archive" | "duplicate" }) => {
      const res = await fetch(`/api/donation-forms/${id}/publish`, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ action }),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? t("formsView.toasts.statusError"))
      return res.json() as Promise<DonationForm>
    },
    onSuccess: (_form, variables) => {
      qc.invalidateQueries({ queryKey: ["donation-forms"] })
      if (variables.action !== "duplicate") {
        // Publishing or archiving can also move another form off its site section.
        qc.invalidateQueries({ queryKey: ["donation-form", variables.id], exact: true })
        qc.invalidateQueries({ queryKey: ["site-preview-data"] })
      }
      toast.success(variables.action === "duplicate" ? t("formsView.toasts.duplicated") : t("formsView.toasts.statusUpdated"))
      if (variables.action === "publish") void remindLegalDocuments()
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : t("formsView.toasts.statusError")),
  })

  const deleteFormMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/donation-forms/${id}`, { method: "DELETE" })
      if (!res.ok) throw new Error((await res.json()).error ?? t("formsView.toasts.deleteError"))
      return res.json()
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["donation-forms"] }); toast.success(t("formsView.toasts.deleted")) },
    onError:   (err) => toast.error(err instanceof Error ? err.message : t("formsView.toasts.deleteError")),
  })

  // Same rule as the DELETE route: a form that has received donations can only be archived.
  function handleDeleteForm(form: DonationForm) {
    const hasDonations = form._count.dons > 0 || form._count.subscriptions > 0
    if (!hasDonations) setDeleteTarget(form)
    else if (form.status === "ARCHIVED") setDeleteBlockedTarget(form)
    else setArchiveTarget({ form, reason: "deleteBlocked" })
  }

  function archiveDescription(target: { form: DonationForm; reason: "archive" | "deleteBlocked" }) {
    const description = target.reason === "deleteBlocked"
      ? t("formsView.deleteBlocked.description", { title: target.form.title })
      : t("formsView.archiveConfirm.description", { title: target.form.title })
    return target.form._count.subscriptions > 0 ? `${description} ${t("formsView.archiveConfirm.recurringNote")}` : description
  }

  const FORM_STATUS_LABEL  = { DRAFT: t("formStatus.draft"), PUBLISHED: t("formStatus.published"), ARCHIVED: t("formStatus.archived") }
  const FORM_STATUS_VARIANT: Record<DonationForm["status"], "secondary" | "default" | "outline"> = {
    DRAFT: "secondary", PUBLISHED: "default", ARCHIVED: "outline",
  }

  // ─── Dons reçus ─────────────────────────────────────────────────────────
  const appliedSearch = searchTermToApply(search)
  const donsParams = new URLSearchParams({
    page:  String(page),
    limit: String(PAGE_SIZE),
    year:  String(yearFilter),
    ...(appliedSearch ? { search: appliedSearch } : {}),
    ...(originFilter !== "all" ? { origin: originFilter } : {}),
  })

  const { data: donsResult, isLoading: loadingDons } = useQuery<DonsResult>({
    queryKey:  ["dashboard-dons", page, yearFilter, appliedSearch, originFilter],
    queryFn:   () => fetch(`/api/dons?${donsParams}`).then(r => r.json()),
    enabled:   tab === "dons",
    staleTime: 0,
  })

  // Fetch-and-save instead of window.open(url, "_blank") — a non-2xx response (association
  // hasn't enabled fiscal receipts, don introuvable, etc.) used to just open a new tab
  // showing raw {"error":"..."} JSON instead of any legible feedback.
  async function downloadRecu(donId: string) {
    try {
      const res = await fetch(`${BASE_PATH}/api/dons/${donId}/recu`)
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        toast.error(body?.error ?? tCommon("error"))
        return
      }
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement("a")
      a.href = url
      a.download = res.headers.get("Content-Disposition")?.match(/filename="(.+)"/)?.[1] ?? `recu-fiscal-${donId}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error(tCommon("error"))
    }
  }

  const dons = donsResult?.data ?? []

  const [infoTarget, setInfoTarget] = useState<Don | null>(null)
  function donAnswers(d: Don): { field: CustomField; value: string | string[] }[] {
    return (d.donationForm?.customFields ?? []).flatMap(field => {
      const value = d.answers?.[field.id]
      const isEmpty = Array.isArray(value) ? value.length === 0 : !value
      return isEmpty ? [] : [{ field, value: value! }]
    })
  }

  // ─── Dons hors ligne en attente d'encaissement ─────────────────────────
  const [pendingPage, setPendingPage] = useState(1)
  const PENDING_PAGE_SIZE = 25
  // Deep-link from the dashboard's "Actions à faire" panel (FORM-119) "chèques à traiter"
  // row — narrows this table to the exact method it counted, instead of the full
  // ESPECES+CHEQUE+VIREMENT pending bucket.
  const pendingMethod = searchParams.get("pendingMethod")

  const { data: pendingResult, isLoading: loadingPending } = useQuery<DonsResult>({
    queryKey:  ["dashboard-dons-pending", pendingPage, pendingMethod],
    queryFn:   () => fetch(`/api/dons?pendingOnly=true&page=${pendingPage}&limit=${PENDING_PAGE_SIZE}${pendingMethod ? `&pendingMethod=${pendingMethod}` : ""}`).then(r => r.json()),
    enabled:   tab === "dons",
    staleTime: 0,
  })
  const pendingDons = pendingResult?.data ?? []
  // Flashes the pending-dons rows a dashboard "Actions à faire" link just filtered down to
  // (FORM-119) — scoped to that table alone so the paid-dons list below doesn't flash too.
  useActionsTodoHighlight(!loadingPending, '[data-highlight-scope="pending-dons"]')

  // Deep-link from a "new donation" notification/e-mail (see notify.ts): land on the "dons"
  // tab and briefly highlight the row so the responsable doesn't have to hunt for it in the
  // list — same pattern as the "commandeId" highlight on the Boutique page. A don can be in
  // either table above depending on its state (paidAt null → pending/"à recevoir" table,
  // otherwise the main paid list — see /api/dons' paidAt filter), so this waits for both
  // queries and searches across both.
  const highlightDonId = searchParams.get("donId")
  const highlightedRef = useRef<string | null>(null)
  const missingHighlightNotifiedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!highlightDonId || tab !== "dons" || loadingDons || loadingPending) return
    // A background refetch (e.g. window refocus — both queries use staleTime: 0) would
    // otherwise re-run this on every refetch and keep yanking the user's scroll back to the
    // row. Only act once per donId; a newly-clicked notification for a different don still
    // gets its own run since highlightDonId itself changes.
    if (highlightedRef.current === highlightDonId) return
    // DataTable renders both a desktop <tr> and a mobile card sharing this data-row-id;
    // only one is visible at a given breakpoint, so highlight whichever one is. A ring
    // (box-shadow) doesn't paint on <tr> in most browsers, so use a background tint instead.
    const els = [...document.querySelectorAll(`[data-row-id="${highlightDonId}"]`)] as HTMLElement[]
    if (!els.length) {
      // The default filters (current year, no search/origin) or pagination on either table
      // can leave the targeted don off the currently-visible list — tell the responsable
      // instead of leaving them staring at a list with nothing highlighted. Guarded to fire
      // once per donId.
      if (missingHighlightNotifiedRef.current !== highlightDonId) {
        missingHighlightNotifiedRef.current = highlightDonId
        toast.info(t("donationsView.toasts.donationNotInFilteredList"))
      }
      return
    }
    highlightedRef.current = highlightDonId
    els.forEach(el => { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.add("bg-primary/10") })
    const highlightTimeout = setTimeout(() => els.forEach(el => el.classList.remove("bg-primary/10")), 2500)
    return () => clearTimeout(highlightTimeout)
  }, [highlightDonId, tab, loadingDons, loadingPending, donsResult, pendingResult, t])

  const encaisserMutation = useMutation({
    mutationFn: async (donId: string) => {
      const res = await fetch(`/api/dons/${donId}/encaisser`, { method: "POST" })
      if (!res.ok) throw new Error((await res.json()).error ?? tCommon("error"))
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dashboard-dons-pending"] })
      qc.invalidateQueries({ queryKey: ["dashboard-dons"] })
      toast.success(t("donationsView.toasts.encaisse"))
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : tCommon("error")),
  })

  const PAYMENT_METHOD_LABEL: Record<string, string> = {
    STRIPE:   t("donationsView.paymentMethod.stripe"),
    ESPECES:  t("donationsView.paymentMethod.especes"),
    CHEQUE:   t("donationsView.paymentMethod.cheque"),
    VIREMENT: t("donationsView.paymentMethod.virement"),
    AUTRE:    t("donationsView.paymentMethod.autre"),
  }

  const ORIGIN_FILTER_LABEL: Record<string, string> = {
    all:             t("donationsView.originFilter.all"),
    form:            t("donationsView.originFilter.form"),
    adhesion:        t("donationsView.originFilter.adhesion"),
    evenementTicket: t("donationsView.originFilter.evenementTicket"),
    evenementPrompt: t("donationsView.originFilter.evenementPrompt"),
    standalone:      t("donationsView.originFilter.standalone"),
    manual:          t("donationsView.originFilter.manual"),
  }

  // Resolves the 5 mutually-exclusive origins a Don can come from (see Don.donationFormId /
  // membershipAddonTierId / evenementTicketTypeId / evenementId in schema.prisma) into the
  // label shown in the "origine" column — plain text, no badge, same treatment the column
  // already used for the donationForm/standalone distinction. evenementTicketType and
  // evenement are kept as two separate branches (not merged into one "event" case) so the
  // label always matches what the origin filter above would bucket the row into.
  function donOrigin(d: Don) {
    if (d.createdBy) {
      const adminLabel = t("donationsView.manualEntryBy", { name: d.createdBy.name ?? d.createdBy.email })
      return (
        <span className="text-sm text-muted-foreground truncate max-w-xs block">
          {adminLabel}
          {d.donationForm && <> · {d.donationForm.title}</>}
        </span>
      )
    }
    if (d.donationForm) return <span className="text-sm truncate max-w-xs block">{d.donationForm.title}</span>
    if (d.membershipAddonTier) {
      const label = t("donationsView.fromMembershipForm", { tier: d.membershipAddonTier.label })
      // membreId is expected to always be set alongside membershipAddonTier (see
      // createMembershipAddonPurchases) but Don.membreId has no explicit onDelete in the
      // schema, defaulting to SetNull — if a hard member deletion is ever introduced, this
      // still shows the right origin, just without the now-dead link.
      return d.membreId ? (
        <Link href={`/dashboard/membres/${d.membreId}`} className="text-sm truncate max-w-xs block hover:underline hover:text-foreground">
          {label}
        </Link>
      ) : (
        <span className="text-sm truncate max-w-xs block">{label}</span>
      )
    }
    if (d.evenementTicketType) {
      const evenement = d.evenementTicketType.evenement
      return (
        <Link href={`/dashboard/evenements/${evenement.id}`} className="text-sm truncate max-w-xs block hover:underline hover:text-foreground">
          {t("donationsView.fromEvenement", { evenement: evenement.title })}
        </Link>
      )
    }
    if (d.evenement) {
      return (
        <Link href={`/dashboard/evenements/${d.evenement.id}`} className="text-sm truncate max-w-xs block hover:underline hover:text-foreground">
          {t("donationsView.fromEvenementPrompt", { evenement: d.evenement.title })}
        </Link>
      )
    }
    return <span className="text-sm text-muted-foreground italic">{t("donationsView.columns.standalone")}</span>
  }

  const pendingColumns: Column<Don>[] = [
    {
      key:    "donor",
      header: t("donationsView.columns.donor"),
      cell: (d) => (
        <div>
          <p className="font-medium">{d.donorType === "COMPANY" ? (d.companyName ?? `${d.firstName} ${d.lastName}`) : `${d.firstName} ${d.lastName}`}</p>
          <p className="text-xs text-muted-foreground">{d.email}</p>
          {d.membershipAddonTier && d.membreId && (
            // Same physical payment as this member's own pending Cotisation (see
            // checkout/route.ts's offline branch) — the two are confirmed independently, so
            // this is here to stop an admin from encaissing one and forgetting the other.
            <Link href={`/dashboard/membres/${d.membreId}`} className="text-xs text-muted-foreground hover:underline hover:text-foreground">
              {t("donationsView.fromMembershipForm", { tier: d.membershipAddonTier.label })}
            </Link>
          )}
        </div>
      ),
    },
    {
      key:    "method",
      header: t("donationsView.columns.method"),
      cell: (d) => <span className="text-sm text-muted-foreground">{d.paymentMethod ? PAYMENT_METHOD_LABEL[d.paymentMethod] : "—"}</span>,
    },
    {
      key:       "amount",
      header:    t("donationsView.columns.amount"),
      className: "w-28 text-right",
      cell: (d) => (
        <span className="font-semibold tabular-nums">
          {parseFloat(d.amount).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}
        </span>
      ),
    },
    ...(canEditDons ? [{
      key:       "actions",
      header:    "",
      className: "w-40",
      cell: (d: Don) => (
        <Button
          size="sm"
          variant="secondary"
          loading={encaisserMutation.isPending && encaisserMutation.variables === d.id}
          disabled={encaisserMutation.isPending && encaisserMutation.variables !== d.id}
          onClick={() => encaisserMutation.mutate(d.id)}
        >
          {t("donationsView.encaisserButton")}
        </Button>
      ),
    }] : []),
  ]

  const donColumns: Column<Don>[] = [
    {
      key:    "donor",
      header: t("donationsView.columns.donor"),
      cell: (d) => (
          <div>
            <p className="font-medium flex items-center gap-1.5">
              {d.donorType === "COMPANY" ? (d.companyName ?? `${d.firstName} ${d.lastName}`) : `${d.firstName} ${d.lastName}`}
              {d.donorType === "COMPANY" && <Badge variant="secondary">Entreprise</Badge>}
              {d.anonymous && <Badge variant="outline">Anonyme</Badge>}
              {donAnswers(d).length > 0 && (
                <button
                  type="button"
                  onClick={() => setInfoTarget(d)}
                  title={t("donationsView.columns.infoTooltip")}
                  className="flex items-center justify-center size-5 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shrink-0"
                >
                  <InfoIcon className="size-3.5" />
                </button>
              )}
            </p>
            <p className="text-xs text-muted-foreground">{d.email}</p>
          </div>
      ),
    },
    {
      key:    "form",
      header: t("donationsView.columns.form"),
      cell: (d) => donOrigin(d),
    },
    {
      key:    "message",
      header: t("donationsView.columns.message"),
      // Hidden on the mobile card view (not on desktop) purely to keep CardList's detail
      // grid at 4 cells — same count DataTable's loading skeleton caps itself at — now that
      // this table has 5 detail columns. The least essential one to drop on a small screen:
      // often empty ("—" below), and still one tap away on desktop.
      hideInCard: true,
      cell: (d) => d.message
        ? <p className="text-sm text-muted-foreground italic truncate max-w-xs">« {d.message} »</p>
        : <span className="text-muted-foreground/40">—</span>,
    },
    {
      key:       "paidAt",
      header:    t("donationsView.columns.date"),
      className: "w-28",
      cell: (d) => d.paidAt ? format(new Date(d.paidAt), "dd/MM/yyyy", { locale: fr }) : <span className="text-muted-foreground">—</span>,
    },
    {
      key:    "method",
      header: t("donationsView.columns.method"),
      cell: (d) => <span className="text-sm text-muted-foreground">{d.paymentMethod ? PAYMENT_METHOD_LABEL[d.paymentMethod] : PAYMENT_METHOD_LABEL.STRIPE}</span>,
    },
    {
      key:       "amount",
      header:    t("donationsView.columns.amount"),
      className: "w-28 text-right",
      cell: (d) => (
        <span className="font-semibold tabular-nums text-green-600 dark:text-green-400">
          +{parseFloat(d.amount).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}
        </span>
      ),
    },
    {
      key:       "receipt",
      header:    "",
      className: "w-10",
      // receiptMode "NONE" never has a receipt to fetch — same dead-end click as clicking
      // it for a form configured not to issue one. Every other case (including null, the
      // standalone /portal/[slug]/don page) still shows the button; downloadRecu's own
      // error toast covers the remaining reasons a receipt might not be available
      // (fiscal receipts not enabled for the association, etc).
      cell: (d) => d.paidAt && d.receiptMode !== "NONE" ? (
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={() => downloadRecu(d.id)}
          title={d.receiptMode === "PARTIAL" && d.deductibleAmount
            ? `Générer le reçu fiscal (partiel : ${parseFloat(d.deductibleAmount).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })} déductible)`
            : "Générer le reçu fiscal"}
        >
          <DownloadSimpleIcon className="size-3.5" />
        </Button>
      ) : null,
    },
  ]

  const totalAmount = donsResult?.totalAmount ?? 0
  const totalCount  = donsResult?.totalCount ?? 0
  const avgAmount   = totalCount > 0 ? totalAmount / totalCount : 0
  const originSuffix = originFilter !== "all" ? ` · ${ORIGIN_FILTER_LABEL[originFilter]}` : ""
  // donsResult.period always describes the association's *current* exercice/year — only valid
  // as this heading while yearFilter is that same current year. A past year picked from the
  // dropdown has no configured exercice to resolve from just its label, so it shows plainly.
  const periodLabel = donsResult?.period && yearFilter === currentYear
    ? formatPeriodLabel(tCommon, donsResult.period)
    : String(yearFilter)
  // `year` is the page's primary scope (always set, not a "filter" in the everyday sense),
  // so only search/origin count here — same reasoning as the reset button and the
  // no-results-vs-no-matches empty state below.
  const hasActiveFilters = !!search || originFilter !== "all"

  // ─── Reçus fiscaux ──────────────────────────────────────────────────────
  // Own filters, separate from the "dons" tab's search (only the year is shared): finding a
  // receipt for one donor shouldn't leave the donations list silently filtered. What's typed
  // is applied after a short pause, like the donations search, so the list doesn't refetch on
  // every keystroke of an amount.
  const emptyRecusFilters = { search: "", minAmount: "", maxAmount: "" }
  const [recusFilterInputs, setRecusFilterInputs] = useState(emptyRecusFilters)
  const [recusFilters, setRecusFilters]           = useState(emptyRecusFilters)
  const [recusPage, setRecusPage]                 = useState(1)
  const recusDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => { if (recusDebounceRef.current) clearTimeout(recusDebounceRef.current) }, [])

  function handleRecusFilterChange(filterName: keyof typeof emptyRecusFilters, filterValue: string) {
    const nextFilters = { ...recusFilterInputs, [filterName]: filterValue }
    setRecusFilterInputs(nextFilters)
    if (recusDebounceRef.current) clearTimeout(recusDebounceRef.current)
    recusDebounceRef.current = setTimeout(() => { setRecusFilters(nextFilters); setRecusPage(1) }, 300)
  }

  function resetRecusFilters() {
    if (recusDebounceRef.current) clearTimeout(recusDebounceRef.current)
    setRecusFilterInputs(emptyRecusFilters)
    setRecusFilters(emptyRecusFilters)
    setRecusPage(1)
  }

  const hasActiveRecusFilters = Object.values(recusFilterInputs).some(filterValue => filterValue.trim() !== "")

  const appliedRecusSearch = searchTermToApply(recusFilters.search)
  const recusParams = new URLSearchParams({
    page:  String(recusPage),
    limit: String(PAGE_SIZE),
    year:  String(yearFilter),
    receiptsOnly: "true",
    ...(appliedRecusSearch            ? { search:    appliedRecusSearch }            : {}),
    ...(recusFilters.minAmount.trim() ? { minAmount: recusFilters.minAmount.trim() } : {}),
    ...(recusFilters.maxAmount.trim() ? { maxAmount: recusFilters.maxAmount.trim() } : {}),
  })

  const { data: recusResult, isLoading: loadingRecus } = useQuery<DonsResult>({
    // The applied search, not the raw input: typing a 1st or 2nd letter must not refetch.
    queryKey:  ["dashboard-dons-recus", yearFilter, recusPage, appliedRecusSearch, recusFilters.minAmount, recusFilters.maxAmount],
    queryFn:   () => fetch(`/api/dons?${recusParams}`).then(r => r.json()),
    enabled:   tab === "recus",
    staleTime: 0,
  })

  const recus = recusResult?.data ?? []

  const recuColumns: Column<Don>[] = [
    {
      key:    "receiptNumber",
      header: t("receiptsView.columns.receiptNumber"),
      className: "w-28 font-mono text-xs",
      cell: (d) => d.receiptNumber,
    },
    {
      key:    "donor",
      header: t("receiptsView.columns.donor"),
      cell: (d) => (
        <div>
          <p className="font-medium">{d.donorType === "COMPANY" ? (d.companyName ?? `${d.firstName} ${d.lastName}`) : `${d.firstName} ${d.lastName}`}</p>
          <p className="text-xs text-muted-foreground">{d.email}</p>
        </div>
      ),
    },
    {
      key:       "issuedAt",
      header:    t("receiptsView.columns.issuedAt"),
      className: "w-28",
      cell: (d) => d.paidAt ? format(new Date(d.paidAt), "dd/MM/yyyy", { locale: fr }) : "—",
    },
    {
      key:       "amount",
      header:    t("receiptsView.columns.amount"),
      className: "w-28 text-right",
      cell: (d) => (
        <span className="font-semibold tabular-nums">
          {parseFloat(d.amount).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}
        </span>
      ),
    },
    {
      key:       "download",
      header:    "",
      className: "w-10",
      cell: (d) => (
        <Button size="icon-sm" variant="ghost" onClick={() => downloadRecu(d.id)} title="Télécharger le reçu">
          <DownloadSimpleIcon className="size-3.5" />
        </Button>
      ),
    },
  ]

  function changeTab(next: Tab) {
    setTab(next)
    const params = new URLSearchParams(searchParams.toString())
    params.set("tab", next)
    router.replace(`/dashboard/dons?${params}`, { scroll: false })
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("title")}
        description={t("description")}
        action={tab === "formulaires" && canEditDons ? (
          <Button size="sm" onClick={() => setNewFormOpen(true)}>
            <PlusIcon className="mr-1.5 size-4" />
            {t("newForm")}
          </Button>
        ) : tab === "dons" && canEditDons ? (
          <div className="flex items-center gap-2">
            {isAdministrator && (
              <Button variant="ghost" size="sm" onClick={() => setResponsableOpen(true)}>
                <GearIcon className="mr-1.5 size-4" />
                {t("responsableModal.openButton")}
              </Button>
            )}
            <Button size="sm" onClick={() => setManualDonOpen(true)}>
              <PlusIcon className="mr-1.5 size-4" />
              {t("donationsView.addManual")}
            </Button>
          </div>
        ) : undefined}
      />

      {/* Tabs */}
      <Tabs value={tab} onValueChange={(v) => changeTab(v as Tab)}>
        <TabsList>
          {([
            { key: "dons",        label: t("tabs.donations"), icon: HandshakeIcon },
            { key: "formulaires", label: t("tabs.forms"),     icon: FileTextIcon },
            { key: "recus",       label: t("tabs.receipts"),  icon: ReceiptIcon },
          ] as const).map(tabOption => (
            <TabsTrigger key={tabOption.key} value={tabOption.key} className="px-4">
              <tabOption.icon className="size-3.5" />
              {tabOption.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {tab === "formulaires" && (
        loadingForms ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="rounded-lg border bg-card overflow-hidden animate-pulse">
                <div className="aspect-[3/1] bg-muted" />
                <div className="p-4 space-y-2">
                  <div className="h-4 w-2/3 rounded bg-muted" />
                  <div className="h-3 w-1/3 rounded bg-muted" />
                </div>
              </div>
            ))}
          </div>
        ) : forms.length === 0 ? (
          <div className="rounded-lg border bg-card p-8 text-center text-sm text-muted-foreground">
            {t("formsView.noForms")}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {forms.map(f => (
              <div key={f.id} className="group rounded-lg border bg-card overflow-hidden">
                <button
                  type="button"
                  onClick={() => router.push(`/dashboard/dons/${f.id}`)}
                  className="block w-full text-left"
                >
                  {f.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={f.imageUrl} alt="" className="aspect-[3/1] w-full object-cover bg-muted" />
                  ) : (
                    <div className="aspect-[3/1] w-full bg-muted flex items-center justify-center">
                      <HandshakeIcon className="size-6 text-muted-foreground" />
                    </div>
                  )}
                </button>
                <div className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => router.push(`/dashboard/dons/${f.id}`)}
                      className="min-w-0 text-left hover:underline decoration-muted-foreground/40 underline-offset-2"
                    >
                      <p className="font-medium truncate">{f.title}</p>
                      <p className="text-xs text-muted-foreground truncate">/{f.slug}</p>
                    </button>
                    {canEditDons ? (
                      <RowActions
                        actions={[
                          { label: t("formsView.actions.edit"), icon: <NotePencilIcon className="size-3.5" />, onClick: () => router.push(`/dashboard/dons/${f.id}`) },
                          { label: t("formsView.actions.duplicate"), icon: <CopyIcon className="size-3.5" />, onClick: () => publishMutation.mutate({ id: f.id, action: "duplicate" }) },
                          ...(f.status === "PUBLISHED"
                            ? [{ label: t("detail.copyLinkButton"), icon: <LinkIcon className="size-3.5" />, onClick: () => handleCopyFormLink(f) }]
                            : []),
                          ...(f.status !== "PUBLISHED"
                            ? [{ label: t("formsView.actions.publish"), icon: <CloudArrowUpIcon className="size-3.5" />, onClick: () => setPublishTarget({ form: f, action: "publish" }) }]
                            : [{ label: t("formsView.actions.unpublish"), icon: <CloudArrowDownIcon className="size-3.5" />, onClick: () => setPublishTarget({ form: f, action: "unpublish" }) }]),
                          ...(f.status !== "ARCHIVED"
                            ? [{ label: t("formsView.actions.archive"), icon: <ArchiveIcon className="size-3.5" />, onClick: () => setArchiveTarget({ form: f, reason: "archive" }) }]
                            : []),
                          {
                            label:       t("formsView.actions.delete"),
                            icon:        <TrashIcon className="size-3.5" />,
                            onClick:     () => handleDeleteForm(f),
                            destructive: true,
                            separator:   true,
                          },
                        ]}
                      />
                    ) : f.status === "PUBLISHED" && (
                      // Copying the public link changes nothing, so a reader keeps it.
                      <RowActions
                        actions={[
                          { label: t("detail.copyLinkButton"), icon: <LinkIcon className="size-3.5" />, onClick: () => handleCopyFormLink(f) },
                        ]}
                      />
                    )}
                  </div>
                  <div className="flex items-center justify-between">
                    <Badge variant={FORM_STATUS_VARIANT[f.status]}>{FORM_STATUS_LABEL[f.status]}</Badge>
                    <span className="text-xs text-muted-foreground">{format(new Date(f.createdAt), "dd/MM/yyyy", { locale: fr })}</span>
                  </div>
                  <div className="flex items-center justify-between border-t pt-3 text-sm">
                    <span className="text-muted-foreground">{f._count.dons} {t("formsView.columns.donorsInline")}</span>
                    <span className="font-semibold tabular-nums">
                      {f.totalAmount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      )}

      {tab === "dons" && (
        <>
          {/* Right under the tabs: the public link/QR is what admins come here to grab. */}
          <DonShareCard />

          {/* KPI totals follow `year` AND `origin` (both deliberate, sticky selections) but
              ignore the free-text `search` (see aggregateWhere in /api/dons) so typing
              doesn't make the cards jump around. The origin suffix below is what tells the
              admin the numbers are currently scoped to one origin, not the association's
              whole year — without it, a plain "Total" would read as the full-year total. */}
          <p className="text-sm font-medium">{periodLabel}</p>
          {/* Same StatTile as the dashboard home, so a total looks the same everywhere. */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatTile
              label={`${t("donationsView.totalLabel")}${originSuffix}`}
              value={totalAmount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}
              icon={TrendUpIcon}
              isLoading={loadingDons}
            />
            <StatTile
              label={`${t("donationsView.donorsLabel")}${originSuffix}`}
              value={totalCount}
              icon={UsersIcon}
              isLoading={loadingDons}
            />
            <StatTile
              label={`${t("donationsView.averageLabel")}${originSuffix}`}
              value={avgAmount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}
              icon={HandshakeIcon}
              isLoading={loadingDons}
            />
          </div>

          {/* Gated on the total count, not this page's rows — otherwise paging to an
              empty last page (e.g. right after encaissing the only item on it) would hide
              the whole section instead of just showing an empty table. */}
          {!!pendingResult?.total && (
            <div className="space-y-2" data-highlight-scope="pending-dons">
              <p className="text-sm font-medium">{t("donationsView.pendingTitle")}</p>
              <DataTable
                columns={pendingColumns}
                data={pendingDons}
                loading={loadingPending}
                keyExtractor={(d) => d.id}
                empty=""
                pagination={pendingResult ? {
                  page:         pendingResult.page,
                  totalPages:   pendingResult.totalPages,
                  total:        pendingResult.total,
                  limit:        pendingResult.limit,
                  onPageChange: (p) => setPendingPage(p),
                } : undefined}
              />
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <SearchInput
              value={searchInput}
              onValueChange={handleSearch}
              onClear={() => { setSearchInput(""); setSearch(""); setPage(1) }}
              placeholder="Rechercher…"
              containerClassName="w-60"
            />
            <Select value={String(yearFilter)} onValueChange={v => { if (v) { setYearFilter(parseInt(v)); setPage(1) } }}>
              <SelectTrigger className="w-36"><SelectValue>{String(yearFilter)}</SelectValue></SelectTrigger>
              <SelectContent>
                {yearOptions.map(y => <SelectItem key={y} value={String(y)}>{String(y)}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={originFilter} onValueChange={v => { setOriginFilter(v ?? "all"); setPage(1) }}>
              <SelectTrigger className="w-40">
                {/* base-ui's SelectValue only auto-resolves a label when Select.Root is given
                    an `items` prop — explicit children is the documented workaround, same
                    pattern as the status filter in cotisations-view.tsx. */}
                <SelectValue>{ORIGIN_FILTER_LABEL[originFilter]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{ORIGIN_FILTER_LABEL.all}</SelectItem>
                <SelectItem value="form">{ORIGIN_FILTER_LABEL.form}</SelectItem>
                <SelectItem value="adhesion">{ORIGIN_FILTER_LABEL.adhesion}</SelectItem>
                <SelectItem value="evenementTicket">{ORIGIN_FILTER_LABEL.evenementTicket}</SelectItem>
                <SelectItem value="evenementPrompt">{ORIGIN_FILTER_LABEL.evenementPrompt}</SelectItem>
                <SelectItem value="standalone">{ORIGIN_FILTER_LABEL.standalone}</SelectItem>
                <SelectItem value="manual">{ORIGIN_FILTER_LABEL.manual}</SelectItem>
              </SelectContent>
            </Select>
            {hasActiveFilters && (
              <Button
                variant="ghost"
                onClick={() => { setSearchInput(""); setSearch(""); setOriginFilter("all"); setPage(1) }}
                className="text-muted-foreground"
              >
                <FunnelXIcon className="size-3.5" />
                {t("donationsView.resetFilters")}
              </Button>
            )}
            <span className="self-center text-sm text-muted-foreground">
              {donsResult?.total ?? 0} don{(donsResult?.total ?? 0) !== 1 ? "s" : ""}
            </span>
          </div>

          <DataTable
            columns={donColumns}
            data={dons}
            loading={loadingDons}
            keyExtractor={(d) => d.id}
            empty={hasActiveFilters ? t("donationsView.noDonationsFiltered") : t("donationsView.noDonations")}
            pagination={donsResult ? {
              page:         donsResult.page,
              totalPages:   donsResult.totalPages,
              total:        donsResult.total,
              limit:        donsResult.limit,
              onPageChange: (p) => setPage(p),
            } : undefined}
          />
        </>
      )}

      {tab === "recus" && (
        <>
          <div className="flex flex-wrap gap-2">
            <SearchInput
              value={recusFilterInputs.search}
              onValueChange={searchValue => handleRecusFilterChange("search", searchValue)}
              onClear={() => handleRecusFilterChange("search", "")}
              placeholder={t("receiptsView.searchPlaceholder")}
              containerClassName="w-60"
            />
            <Select value={String(yearFilter)} onValueChange={v => { if (v) { setYearFilter(parseInt(v)); setRecusPage(1) } }}>
              <SelectTrigger className="w-36"><SelectValue>{String(yearFilter)}</SelectValue></SelectTrigger>
              <SelectContent>
                {yearOptions.map(y => <SelectItem key={y} value={String(y)}>{String(y)}</SelectItem>)}
              </SelectContent>
            </Select>
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={recusFilterInputs.minAmount}
              onChange={event => handleRecusFilterChange("minAmount", event.target.value)}
              placeholder={t("receiptsView.minAmount")}
              aria-label={t("receiptsView.minAmount")}
              className="w-36"
            />
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={recusFilterInputs.maxAmount}
              onChange={event => handleRecusFilterChange("maxAmount", event.target.value)}
              placeholder={t("receiptsView.maxAmount")}
              aria-label={t("receiptsView.maxAmount")}
              className="w-36"
            />
            {hasActiveRecusFilters && (
              <Button variant="ghost" onClick={resetRecusFilters} className="text-muted-foreground">
                <FunnelXIcon className="size-3.5" />
                {t("donationsView.resetFilters")}
              </Button>
            )}
            <span className="self-center text-sm text-muted-foreground">
              {t("receiptsView.count", { count: recusResult?.total ?? 0 })}
            </span>
          </div>
          <DataTable
            columns={recuColumns}
            data={recus}
            loading={loadingRecus}
            keyExtractor={(d) => d.id}
            empty={hasActiveRecusFilters ? t("receiptsView.noReceiptsFiltered") : t("receiptsView.noReceipts")}
            pagination={recusResult ? {
              page:         recusResult.page,
              totalPages:   recusResult.totalPages,
              total:        recusResult.total,
              limit:        recusResult.limit,
              onPageChange: (nextPage) => setRecusPage(nextPage),
            } : undefined}
          />
        </>
      )}

      {/* Donation custom field answers */}
      <Modal
        open={!!infoTarget}
        onOpenChange={(open) => !open && setInfoTarget(null)}
        title={infoTarget ? (infoTarget.donorType === "COMPANY" ? (infoTarget.companyName ?? `${infoTarget.firstName} ${infoTarget.lastName}`) : `${infoTarget.firstName} ${infoTarget.lastName}`) : ""}
        size="sm"
      >
        {infoTarget && (
          <div className="space-y-3 py-2 text-sm">
            {donAnswers(infoTarget).map(({ field, value }) => (
              <div key={field.id}>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{field.label}</p>
                <p>{formatFieldAnswer(value)}</p>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <AddManualDonModal open={manualDonOpen} onOpenChange={setManualDonOpen} />
      <DonResponsableModal open={responsableOpen} onOpenChange={setResponsableOpen} />

      {/* New form modal */}
      <Modal
        open={newFormOpen}
        onOpenChange={(o) => { if (!o) { setNewFormOpen(false); setNewFormTitle("") } }}
        title={t("newFormModal.title")}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setNewFormOpen(false)}>{tCommon("cancel")}</Button>
            <Button
              loading={createFormMutation.isPending}
              disabled={!newFormTitle.trim()}
              onClick={() => createFormMutation.mutate(newFormTitle.trim())}
            >
              {t("newFormModal.createButton")}
            </Button>
          </>
        }
      >
        <div className="space-y-2 py-1">
          <Label htmlFor="new-form-title">{t("newFormModal.titleLabel")}</Label>
          <Input
            id="new-form-title"
            value={newFormTitle}
            onChange={(e) => setNewFormTitle(e.target.value)}
            placeholder={t("newFormModal.titlePlaceholder")}
            autoFocus
          />
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}
        title={t("formsView.deleteTitle")}
        description={t("formsView.deleteDescription", { title: deleteTarget?.title ?? "" })}
        confirmLabel={tCommon("delete")}
        loading={deleteFormMutation.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteFormMutation.mutate(deleteTarget.id)
          setDeleteTarget(null)
        }}
      />

      <ConfirmDialog
        open={!!archiveTarget}
        onOpenChange={(open) => { if (!open) setArchiveTarget(null) }}
        title={archiveTarget?.reason === "deleteBlocked" ? t("formsView.deleteBlocked.title") : t("formsView.archiveConfirm.title")}
        description={archiveTarget ? archiveDescription(archiveTarget) : ""}
        confirmLabel={t("formsView.archiveConfirm.confirmLabel")}
        confirmVariant="default"
        loading={publishMutation.isPending && publishMutation.variables?.action === "archive"}
        onConfirm={() => {
          if (archiveTarget)
            publishMutation.mutate({ id: archiveTarget.form.id, action: "archive" }, { onSuccess: () => setArchiveTarget(null) })
        }}
      />

      <Modal
        open={!!deleteBlockedTarget}
        onOpenChange={(open) => { if (!open) setDeleteBlockedTarget(null) }}
        title={t("formsView.deleteBlocked.title")}
        description={t("formsView.deleteBlocked.descriptionArchived", { title: deleteBlockedTarget?.title ?? "" })}
        size="sm"
        footer={
          <Button variant="outline" onClick={() => setDeleteBlockedTarget(null)}>
            {tCommon("close")}
          </Button>
        }
      />

      <ConfirmDialog
        open={!!publishTarget}
        onOpenChange={(o) => { if (!o) setPublishTarget(null) }}
        title={publishTarget?.action === "publish" ? t("formsView.publishConfirm.title") : t("formsView.unpublishConfirm.title")}
        description={publishTarget?.action === "publish"
          ? publishConfirmDescription({
              form:                 publishTarget.form,
              forms,
              sections:             siteConfigData?.config?.sections ?? [],
              donsModuleEnabled:    modules.dons,
              fallbackSectionTitle: SECTION_LABELS.dons,
              translate:            t,
            })
          : t("formsView.unpublishConfirm.description")}
        confirmLabel={publishTarget?.action === "publish" ? t("formsView.publishConfirm.confirmLabel") : t("formsView.unpublishConfirm.confirmLabel")}
        confirmVariant="default"
        loading={publishMutation.isPending}
        onConfirm={() => {
          if (publishTarget) publishMutation.mutate({ id: publishTarget.form.id, action: publishTarget.action })
          setPublishTarget(null)
        }}
      />
    </div>
  )
}
