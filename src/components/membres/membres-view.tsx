"use client"

import { MembreActivityLog } from "@/components/membres/membre-activity-log"
import { DateField } from "@/components/ui/date-field"
import { MembreForm } from "@/components/membres/membre-form"
import { MemberCardModal } from "@/components/member-card/member-card-modal"
import { MembresStatsModal, type MembresStats } from "@/components/membres/membres-stats-modal"
import { SendEmailModal } from "@/components/membres/send-email-modal"
import { SendSmsModal } from "@/components/membres/send-sms-modal"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { DataTable, type Column } from "@/components/ui/data-table"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { FilterSelect } from "@/components/ui/filter-select"
import { FormField } from "@/components/ui/form-field"
import { MembreTypeBadge } from "@/components/ui/membre-type-badge"
import { Modal } from "@/components/ui/modal"
import { PageHeader } from "@/components/ui/page-header"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { RowActions } from "@/components/ui/row-actions"
import { SearchInput } from "@/components/ui/search-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SelectField } from "@/components/ui/select-field"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { useMembreTypes } from "@/hooks/use-membre-types"
import { useChangeRole, useCreateAccess, useCreateMembre, useDeleteMembre, useMembre, useMembresPaginated, useMembreCountryOptions, useResendPaymentLink, useUpdateMembre, membresFilterParams, type MembresFilters } from "@/hooks/use-membres"
import { ApiError } from "@/lib/api-error"
import { MEMBER_LIMIT_ERROR_CODE } from "@/lib/api-error-codes"
import { BASE_PATH } from "@/lib/env"
import { exportMembresPdf } from "@/lib/pdf/membres-export-client"
import type { MembreCreateInput, MembreInput } from "@/lib/schemas"
import { useCurrentUser, useHasAccess, useIsAdministrator, useMemberCardEnabled, useModules } from "@/lib/user-context"
import { useMembershipFillForms } from "@/hooks/use-membership-tier-options"
import { ArrowsDownUpIcon, CaretDownIcon, FunnelSimpleIcon, ChartBarIcon, ClockCounterClockwiseIcon, EyeIcon, IdentificationCardIcon, KeyIcon, PaperPlaneTiltIcon, PencilSimpleIcon, PlusIcon, ShieldIcon, TrashIcon } from "@phosphor-icons/react/dist/ssr"
import { useQuery } from "@tanstack/react-query"
import { format } from "date-fns"
import { fr } from "date-fns/locale"
import { useTranslations } from "next-intl"
import { useRouter, useSearchParams } from "next/navigation"
import { useActionsTodoHighlight } from "@/hooks/use-actions-todo-highlight"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"


type MembreTypeRef = { id: string; name: string; color: string }

type UserRole = "ADMIN" | "PRESIDENT" | "TRESORIER" | "SECRETAIRE" | "EQUIPE" | "MEMBRE"

type Membre = {
  id:            string
  photoUrl:      string | null
  firstName:     string
  lastName:      string
  email:         string | null
  phone:         string | null
  address:       string | null
  // Résolu server-side depuis Membre.answers (voir GET /api/membres) — pas une colonne.
  mobile:        string | null
  birthDate:     string | null
  civilite:      "MME" | "MLLE" | "M" | null
  sexe:          "HOMME" | "FEMME" | null
  // Ces quatre champs n'apparaissent plus nulle part dans cet écran — ils alimentent seulement
  // les hidden inputs de MembreForm (voir CLAUDE.md field-removal) pour que sauvegarder depuis
  // la liste ne réécrive pas la valeur existante avec du vide. Ne pas les retirer d'ici, même
  // s'ils semblent morts : GET /api/membres doit continuer à les renvoyer (actuellement via un
  // `include` sans `select` restrictif — voir la route).
  groupeSanguin: "A_POSITIF" | "A_NEGATIF" | "B_POSITIF" | "B_NEGATIF" | "AB_POSITIF" | "AB_NEGATIF" | "O_POSITIF" | "O_NEGATIF" | null
  allergies:     string | null
  possedeTshirt: boolean | null
  tailleTshirt:  "XS" | "S" | "M" | "L" | "XL" | "XXL" | "XXXL" | null
  preferredLocale: string | null
  spokenLanguage: string | null
  status:        "PENDING" | "ACTIF" | "INACTIF" | "SUSPENDU"
  adherentOverride: boolean | null
  isAdherent:       boolean
  // Scalar columns GET /api/membres already returns — needed so that editing from the list
  // posts them back instead of an empty input that would erase them.
  notes:               string | null
  imageRightsConsent:  boolean | null
  guardianName:        string | null
  guardianPhone:       string | null
  secondGuardianName:  string | null
  secondGuardianPhone: string | null
  typeId:        string | null
  type:          MembreTypeRef | null
  responsableId: string | null
  joinedAt:      string
  userId:        string | null
  user:          { role: UserRole } | null
}

type Translator = ReturnType<typeof useTranslations>

function getRoleLabels(t: Translator): Record<UserRole, string> {
  return {
    ADMIN:      t("membres.form.role.admin"),
    PRESIDENT:  t("membres.form.role.president"),
    TRESORIER:  t("membres.form.role.tresorier"),
    SECRETAIRE: t("membres.form.role.secretaire"),
    EQUIPE:     t("membres.form.role.equipe"),
    MEMBRE:     t("membres.form.role.membre"),
  }
}

function getRoleOptions(t: Translator): { value: UserRole; label: string }[] {
  return [
    { value: "MEMBRE",     label: t("membres.form.role.membre")     },
    { value: "EQUIPE",     label: t("membres.form.role.equipe")     },
    { value: "SECRETAIRE", label: t("membres.form.role.secretaire") },
    { value: "TRESORIER",  label: t("membres.form.role.tresorier")  },
    { value: "PRESIDENT",  label: t("membres.form.role.president")  },
    { value: "ADMIN",      label: t("membres.form.role.admin")      },
  ]
}

// The per-field filters that live behind the "Filtres" popover. Kept out of the toolbar
// itself: eight controls in a row stops being a toolbar and starts being a form.
type AdvancedFilters = {
  firstName?:     string
  lastName?:      string
  address?:       string
  // Separate from `address` above: an exact match against real stored values (see
  // useMembreCountryOptions), not a substring search — picking "France" shouldn't also match
  // every row whose street happens to contain the word.
  country?:       string
  birthDateFrom?: string
  birthDateTo?:   string
}
const EMPTY_ADVANCED: AdvancedFilters = {}

function getStatusBadge(t: Translator): Record<Membre["status"], { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> {
  return {
    PENDING:  { label: t("membres.form.status.pending"),  variant: "outline"     },
    ACTIF:    { label: t("membres.form.status.actif"),    variant: "default"     },
    INACTIF:  { label: t("membres.form.status.inactif"),  variant: "secondary"   },
    SUSPENDU: { label: t("membres.form.status.suspendu"), variant: "destructive" },
  }
}

export function ChangeRoleModal({
  membre,
  onClose,
}: {
  membre: Membre
  onClose: () => void
}) {
  const t = useTranslations()
  const router           = useRouter()
  const [role, setRole] = useState<UserRole>(membre.user?.role ?? "MEMBRE")
  const mutation        = useChangeRole()
  const currentUser     = useCurrentUser()

  const allRoleOptions = getRoleOptions(t)
  const roleOptions = currentUser.role === "ADMIN"
    ? allRoleOptions
    : allRoleOptions.filter(o => o.value !== "ADMIN")

  // EQUIPE (Membre de l'équipe) is the one role whose profile (ROLE_PROFILES in
  // permissions.ts) grants nothing beyond "Tableau de bord: Lecture" — every other
  // assignable role (SECRETAIRE, TRESORIER, PRESIDENT, ADMIN) already comes with a real
  // default profile. Newly assigning it resets stored permissions to that profile
  // server-side (see roleChanged in membres/[id]/role/route.ts), so without a nudge here
  // the person lands in a near-empty dashboard and it looks like the role "did nothing".
  const movingIntoEquipe = role === "EQUIPE" && role !== (membre.user?.role ?? "MEMBRE")

  async function handleSave() {
    try {
      await mutation.mutateAsync({ id: membre.id, role })
      if (movingIntoEquipe) {
        toast.success(t("membres.view.toasts.roleUpdated"), {
          action: {
            label:   t("membres.view.toasts.configureAccess"),
            onClick: () => router.push(`${BASE_PATH}/dashboard/parametres?tab=equipe`),
          },
        })
      } else {
        toast.success(t("membres.view.toasts.roleUpdated"))
      }
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("common.error"))
    }
  }

  return (
    <Modal open onOpenChange={open => { if (!open) onClose() }} title={t("membres.view.changeRoleTitle")}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {t("membres.view.changeRoleDescription", { name: `${membre.firstName} ${membre.lastName}` })}
        </p>
        <Select value={role} onValueChange={v => setRole(v as UserRole)}>
          <SelectTrigger>
            <SelectValue>{roleOptions.find(o => o.value === role)?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {roleOptions.map(o => (
              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {movingIntoEquipe && (
          <p className="text-sm text-muted-foreground">{t("membres.view.changeRoleEquipeHint")}</p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>{t("common.cancel")}</Button>
          <Button onClick={handleSave} loading={mutation.isPending}>{t("common.save")}</Button>
        </div>
      </div>
    </Modal>
  )
}

const PAGE_SIZE = 20

export function MembresView() {
  const t                               = useTranslations()
  const router                          = useRouter()
  const searchParams                    = useSearchParams()
  const currentUser                     = useCurrentUser()
  const modules                         = useModules()
  const memberCardEnabled               = useMemberCardEnabled()
  // FORM-34: a "Lecteur" sees and exports members but changes nothing; e-mails/SMS belong to
  // the Communication area; role changes to administrators (same rules as the API).
  const canEditMembres                  = useHasAccess("membres", "edit")
  const canEditAdhesions                = useHasAccess("adhesions", "edit")
  const canSendCommunication            = useHasAccess("communication", "edit")
  const isAdministrator                 = useIsAdministrator()
  const { data: fillForms = [] }        = useMembershipFillForms(modules.cotisations)
  const [page, setPage]                 = useState(1)
  const [searchInput, setSearchInput]   = useState("")
  const [search, setSearch]             = useState("")
  // Pré-rempli depuis l'URL : l'accueil renvoie ici avec ?status=… (FORM-119) pour ouvrir
  // directement sur les adhésions en attente plutôt que sur la liste entière — même
  // convention que cotisations-view.tsx.
  const [statusFilter, setStatusFilter] = useState<string>(() => searchParams.get("status") ?? "")
  const [typeFilter, setTypeFilter]     = useState<string>("")
  const [adherentFilter, setAdherentFilter] = useState<string>("")
  const [sortFilter, setSortFilter]         = useState<string>("")
  // Applied vs draft: the popover's inputs edit `advancedDraft`, and only "Appliquer" copies
  // it into `advanced`, which is what the query reads. Committing on each keystroke would
  // mean a request per character across five fields — and a date input fires onChange on
  // partial, meaningless dates while the user is still typing the year.
  const [advanced,      setAdvanced]      = useState<AdvancedFilters>(EMPTY_ADVANCED)
  const [advancedDraft, setAdvancedDraft] = useState<AdvancedFilters>(EMPTY_ADVANCED)
  const [filtersOpen,   setFiltersOpen]   = useState(false)
  // ?nouveau=1 — lien « Ajouter un membre » du panneau « Premiers pas » : ouvre directement
  // le formulaire de création existant.
  const [createOpen, setCreateOpen]       = useState(() => searchParams.get("nouveau") === "1")
  const [editTarget, setEditTarget]       = useState<Membre | null>(null)
  const [deleteTarget, setDeleteTarget]   = useState<Membre | null>(null)
  const [emailOpen, setEmailOpen]         = useState(false)
  const [smsOpen,   setSmsOpen]           = useState(false)
  const [statsOpen, setStatsOpen]         = useState(false)
  const [historyTarget, setHistoryTarget] = useState<Membre | null>(null)
  const [roleTarget, setRoleTarget]       = useState<Membre | null>(null)
  const [memberCardTarget, setMemberCardTarget] = useState<Membre | null>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current) }, [])

  const filters: MembresFilters = {
    search:   search        || undefined,
    status:   statusFilter  || undefined,
    typeId:   typeFilter    || undefined,
    adherent: adherentFilter || undefined,
    sort:     sortFilter     || undefined,
    ...advanced,
  }
  const activeAdvancedCount = Object.values(advanced).filter(Boolean).length
  // `sortFilter` reste dehors : il réordonne la liste, il ne la restreint jamais. Le compter
  // ferait dire « Aucun membre ne correspond aux filtres » à une association réellement vide.
  const hasActiveFilters    = !!(statusFilter || typeFilter || adherentFilter) || activeAdvancedCount > 0

  function applyAdvanced(next: AdvancedFilters) {
    setAdvanced(next)
    setAdvancedDraft(next)
    setPage(1)
    setFiltersOpen(false)
  }

  // Built from the very same filters the list is querying — previously this dropped the
  // membership filter, so exporting a list narrowed to "Adhérents" silently handed back
  // every member.
  function buildExportParams(){
    return membresFilterParams(filters)
  }

  function handleExportXlsx() {
    if (!result?.total) {
      toast.error(t("membres.view.toasts.noMembersToExport"))
      return
    }
    const params = buildExportParams()
    params.set("format", "xlsx")
    window.location.href = `${BASE_PATH}/api/membres/export?${params}`
  }

  function handleSearch(val: string) {
    setSearchInput(val)
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => { setSearch(val); setPage(1) }, 300)
  }

  const { data: types = [] } = useMembreTypes()
  const { data: countryOptions = [], isError: countryOptionsError, isLoading: countryOptionsLoading } = useMembreCountryOptions()
  const { data: result, isLoading } = useMembresPaginated(page, PAGE_SIZE, filters)
  // Flashes the rows a dashboard "Actions à faire" link just filtered down to (FORM-119).
  useActionsTodoHighlight(!isLoading)
  const { data: stats } = useQuery<MembresStats>({
    queryKey: ["membres", "stats"],
    queryFn:  () => fetch("/api/membres/stats").then(r => r.json()),
    enabled:  statsOpen,
  })
  const membres = (result?.data ?? []) as Membre[]

  useEffect(() => {
    if (result && result.totalPages > 0 && page > result.totalPages) setPage(result.totalPages)
  }, [result, page])

  const createMutation      = useCreateMembre()
  const updateMutation      = useUpdateMembre(editTarget?.id ?? "")
  // La listagem não traz os campos personalizados do formulário de adesão (voir MembreDetail
  // vs le type Membre local ci-dessus) — cette requête additionnelle, déclenchée seulement à
  // l'ouverture du modal, les récupère pour que "Éditer" depuis la liste se comporte comme
  // "Éditer" depuis la fiche détail.
  const { data: editTargetDetail, isLoading: editTargetDetailLoading } = useMembre(editTarget?.id ?? "")
  const deleteMutation      = useDeleteMembre()
  const createAccessMutation = useCreateAccess()
  const resendPaymentLinkMutation = useResendPaymentLink()

  async function handleCreateAccess(m: Membre) {
    try {
      await createAccessMutation.mutateAsync(m.id)
      toast.success(t("membres.view.toasts.accessCreated", { name: `${m.firstName} ${m.lastName}` }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("common.error"))
    }
  }

  async function handleResendPaymentLink(m: Membre) {
    try {
      await resendPaymentLinkMutation.mutateAsync(m.id)
      toast.success(t("membres.view.toasts.paymentLinkResent", { name: `${m.firstName} ${m.lastName}` }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("common.error"))
    }
  }

  async function handleCreate(data: MembreCreateInput) {
    try {
      await createMutation.mutateAsync(data)
      toast.success(t("membres.view.toasts.memberAdded"))
      setCreateOpen(false)
    } catch (err) {
      if (err instanceof ApiError && err.code === MEMBER_LIMIT_ERROR_CODE) {
        toast.error(err.message, {
          action: {
            label:   t("membres.view.toasts.viewSubscription"),
            onClick: () => router.push("/dashboard/parametres?tab=abonnement"),
          },
        })
        return
      }
      toast.error(err instanceof Error ? err.message : t("common.error"))
    }
  }

  async function handleUpdate(data: MembreInput) {
    try {
      await updateMutation.mutateAsync(data)
      toast.success(t("membres.view.toasts.memberUpdated"))
      setEditTarget(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("common.error"))
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return
    try {
      const { unlinkedDependants } = await deleteMutation.mutateAsync(deleteTarget.id)
      toast.success(unlinkedDependants > 0
        ? t("membres.view.toasts.memberDeletedWithUnlink", { count: unlinkedDependants })
        : t("membres.view.toasts.memberDeleted"))
      setDeleteTarget(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("common.error"))
    }
  }

  const roleLabels = getRoleLabels(t)
  const statusBadge = getStatusBadge(t)

  const columns: Column<Membre>[] = [
    {
      key: "name",
      header: t("membres.view.columns.member"),
      cell: (m) => (
        <div className="flex items-center gap-2.5">
          {m.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={m.photoUrl}
              alt=""
              className="size-8 rounded-full object-cover shrink-0"
            />
          ) : (
            <div className="size-8 rounded-full bg-muted flex items-center justify-center text-xs font-medium text-muted-foreground shrink-0">
              {m.firstName[0]}{m.lastName[0]}
            </div>
          )}
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-baseline gap-x-2 gap-y-0.5 flex-wrap">
              <p className="font-medium">{m.lastName} {m.firstName}</p>
              {m.type && <MembreTypeBadge name={m.type.name} color={m.type.color} />}
              {m.user && m.user.role !== "MEMBRE" && (
                <span className="text-xs text-muted-foreground whitespace-nowrap">{roleLabels[m.user.role]}</span>
              )}
            </div>
            {m.email && <p className="text-xs text-muted-foreground truncate">{m.email}</p>}
          </div>
        </div>
      ),
    },
    {
      key: "phone",
      header: t("membres.view.columns.phone"),
      cell: (m) => m.phone ?? <span className="text-muted-foreground text-xs">—</span>,
      hideInCard: true,
    },
    {
      key: "joinedAt",
      header: t("membres.view.columns.memberSince"),
      cell: (m) => <span className="text-muted-foreground">{format(new Date(m.joinedAt), "MMM yyyy", { locale: fr })}</span>,
      hideInCard: true,
    },
    {
      key: "status",
      header: t("membres.view.columns.status"),
      cell: (m) => {
        const s = statusBadge[m.status]
        return <Badge variant={s.variant}>{s.label}</Badge>
      },
    },
    ...(modules.cotisations ? [{
      key: "adherent",
      header: t("membres.view.columns.membership"),
      cell: (m: Membre) => (
        m.isAdherent
          ? <span>{t("membres.view.membershipAdherent")}</span>
          : <span className="text-muted-foreground">{t("membres.view.membershipBenevole")}</span>
      ),
    }] : []),
    {
      key: "actions",
      header: "",
      className: "w-10",
      cell: (m) => {
        const isSelf = m.userId === currentUser.id
        return (
          <RowActions actions={[
            { label: t("membres.view.actions.view"), icon: <EyeIcon className="size-3.5" />, onClick: () => router.push(`/dashboard/membres/${m.id}`) },
            // The cotisations module makes a card possible; the association's own switch makes
            // it exist (see the dashboard layout) — without both, the row action could only
            // ever open a modal saying the card is unavailable.
            ...(canEditMembres && modules.cotisations && memberCardEnabled ? [
              { label: t("memberCard.manager.rowAction"), icon: <IdentificationCardIcon className="size-3.5" />, onClick: () => setMemberCardTarget(m) },
            ] : []),
            ...(canEditMembres ? [
              { label: t("membres.view.actions.edit"),   icon: <PencilSimpleIcon  className="size-3.5" />, onClick: () => setEditTarget(m) },
            ] : []),
            { label: t("membres.view.actions.history"), icon: <ClockCounterClockwiseIcon className="size-3.5" />, onClick: () => setHistoryTarget(m) },
            ...(isAdministrator && m.userId && !isSelf ? [
              { label: t("membres.view.actions.changeRole"), icon: <ShieldIcon className="size-3.5" />, onClick: () => setRoleTarget(m) },
            ] : []),
            ...(canEditMembres && !m.userId && m.email ? [
              { label: t("membres.view.actions.createAccess"), icon: <KeyIcon className="size-3.5" />, onClick: () => handleCreateAccess(m) },
            ] : []),
            // Resending the cotisation payment link is an "adhesions" edit, not "membres" —
            // same area as every other cotisation write (resend-payment-link/route.ts).
            ...(canEditAdhesions && !m.userId && m.email ? [
              { label: t("membres.view.actions.resendPaymentLink"), icon: <PaperPlaneTiltIcon className="size-3.5" />, onClick: () => handleResendPaymentLink(m) },
            ] : []),
            ...(canEditMembres && !isSelf ? [
              { label: t("membres.view.actions.delete"), icon: <TrashIcon className="size-3.5" />, destructive: true, separator: true, onClick: () => setDeleteTarget(m) },
            ] : []),
          ]} />
        )
      },
    },
  ]

  const descriptionText = search
    ? t("membres.view.resultsCount", { count: result?.total ?? 0 })
    : t("membres.view.membersCount", { count: result?.total ?? 0 })

  // Signups from a "validation sur demande" form land as PENDING and were, until now,
  // announced nowhere — the list looked identical whether or not anything awaited review.
  // Counted association-wide by the API (not through the current filters), so it stays
  // truthful while the list is narrowed; hidden once PENDING is the active filter, where the
  // row count already says the same thing.
  const pendingCount = result?.pendingCount ?? 0
  const showPending  = pendingCount > 0 && statusFilter !== "PENDING"

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("membres.view.title")}
        description={
          showPending ? (
            <span className="flex flex-wrap items-center gap-1.5">
              {descriptionText}
              <span aria-hidden>·</span>
              <button
                type="button"
                onClick={() => { setStatusFilter("PENDING"); setPage(1) }}
                className="font-medium text-foreground underline underline-offset-2 transition-colors hover:text-primary"
              >
                {t("membres.view.pendingRequests", { count: pendingCount })}
              </button>
            </span>
          ) : descriptionText
        }
        action={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      size="icon-sm"
                      variant="outline"
                      aria-label={t("membres.view.stats")}
                      onClick={() => setStatsOpen(true)}
                    />
                  }
                >
                  <ChartBarIcon />
                </TooltipTrigger>
                <TooltipContent>{t("membres.view.stats")}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            {canSendCommunication && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button size="sm" variant="outline" aria-label={t("membres.view.communication")} />}>
                <PaperPlaneTiltIcon className="size-4 sm:hidden" />
                <span className="hidden sm:inline">{t("membres.view.communication")}</span>
                <CaretDownIcon className="ml-1 size-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setEmailOpen(true)}>
                  {t("membres.view.sendEmail")}
                </DropdownMenuItem>
                {modules.sms && (
                  <DropdownMenuItem onClick={() => setSmsOpen(true)}>
                    {t("membres.view.sendSms")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button size="sm" variant="outline" aria-label={t("membres.view.data")} />}>
                <ArrowsDownUpIcon className="size-4 sm:hidden" />
                <span className="hidden sm:inline">{t("membres.view.data")}</span>
                <CaretDownIcon className="ml-1 size-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canEditMembres && (
                <>
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => router.push("/dashboard/membres/import")}>
                    {t("membres.importWizard.title")}
                  </DropdownMenuItem>
                  {/* Reading handwriting needs the IA module (and the association's own key). */}
                  {modules.ia && (
                    <>
                      <DropdownMenuItem onClick={() => router.push("/dashboard/membres/import-fiches")}>
                        {t("paperFormScan.menuItem")}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => router.push("/dashboard/membres/fiches-papier")}>
                        {t("paperFormScan.manageTemplatesMenuItem")}
                      </DropdownMenuItem>
                    </>
                  )}
                  <DropdownMenuItem onClick={() => router.push("/dashboard/membres/duplicates")}>
                    {t("membreDuplicates.list.menuItem")}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                </>
                )}
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t("membres.view.export")}</DropdownMenuLabel>
                  <DropdownMenuItem onClick={handleExportXlsx}>
                    {t("membres.view.exportExcel")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => exportMembresPdf(buildExportParams())}>
                    {t("membres.view.exportPdf")}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => window.open(`${BASE_PATH}/api/membres/fiche-vierge`, "_blank")}>
                    {t("membres.view.blankFormPdf")}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {/* Avec au moins un formulaire d'adhésion publié, « Ajouter » propose de le
                remplir à la place de l'adhérent (mode admin du formulaire public — la
                personne reçoit alors le lien de paiement par email) en plus de l'ajout
                manuel classique. Sans formulaire (ou sans slug résolu), bouton simple. Also
                requires "adhesions" edit — submitting that flow creates a Cotisation
                server-side (admin-registration/route.ts), same as every other cotisation
                write. */}
            {!canEditMembres ? null : fillForms.length > 0 && currentUser.associationSlug && canEditAdhesions ? (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button size="sm" />}>
                  <PlusIcon className="mr-1.5 size-4" />
                  {t("common.add")}
                  <CaretDownIcon className="ml-1 size-3" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t("membres.view.addViaForm")}</DropdownMenuLabel>
                    {fillForms.map(f => (
                      <DropdownMenuItem key={f.id} onClick={() => router.push(`/${currentUser.associationSlug}/adhesion/${f.slug}?admin=1`)}>
                        {f.title}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setCreateOpen(true)}>
                    {t("membres.view.addManual")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <PlusIcon className="mr-1.5 size-4" />
                {t("common.add")}
              </Button>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap gap-2">
        <SearchInput
          placeholder={t("membres.view.searchPlaceholder")}
          value={searchInput}
          onValueChange={handleSearch}
          onClear={() => {
            if (debounceRef.current) clearTimeout(debounceRef.current)
            setSearchInput("")
            setSearch("")
            setPage(1)
          }}
          containerClassName="w-72"
        />

        <FilterSelect
          value={statusFilter}
          onValueChange={v => { setStatusFilter(v); setPage(1) }}
          options={[
            { value: "PENDING",  label: t("membres.view.statusOptions.pending")   },
            { value: "ACTIF",    label: t("membres.view.statusOptions.actifs")    },
            { value: "INACTIF",  label: t("membres.view.statusOptions.inactifs")  },
            { value: "SUSPENDU", label: t("membres.view.statusOptions.suspendus") },
          ]}
          placeholder={t("membres.view.allStatuses")}
          width="w-40"
        />

        {types.length > 0 && (
          <FilterSelect
            value={typeFilter}
            onValueChange={v => { setTypeFilter(v); setPage(1) }}
            options={types.map(type => ({ value: type.id, label: type.name }))}
            placeholder={t("membres.view.allTypes")}
            width="w-40"
          />
        )}

        {modules.cotisations && (
          <FilterSelect
            value={adherentFilter}
            onValueChange={v => { setAdherentFilter(v); setPage(1) }}
            options={[
              { value: "ADHERENT", label: t("membres.view.adherentOptions.adherents") },
              { value: "BENEVOLE", label: t("membres.view.adherentOptions.benevoles")  },
            ]}
            placeholder={t("membres.view.allMembership")}
            width="w-40"
          />
        )}

        <FilterSelect
          value={sortFilter}
          onValueChange={v => { setSortFilter(v); setPage(1) }}
          options={[
            { value: "recent", label: t("membres.view.sortOptions.recent") },
            { value: "oldest", label: t("membres.view.sortOptions.oldest") },
          ]}
          placeholder={t("membres.view.sortDefault")}
          width="w-44"
        />

        <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
          <PopoverTrigger
            render={
              <Button type="button" variant="outline">
                <FunnelSimpleIcon className="size-4" />
                {t("membres.view.filters.trigger")}
                {activeAdvancedCount > 0 && (
                  <span className="text-muted-foreground">· {activeAdvancedCount}</span>
                )}
              </Button>
            }
          />
          <PopoverContent align="start" className="w-80 gap-3 p-3">
            <FormField
              label={t("membres.view.filters.firstName")}
              value={advancedDraft.firstName ?? ""}
              onChange={e => setAdvancedDraft(d => ({ ...d, firstName: e.target.value }))}
            />
            <FormField
              label={t("membres.view.filters.lastName")}
              value={advancedDraft.lastName ?? ""}
              onChange={e => setAdvancedDraft(d => ({ ...d, lastName: e.target.value }))}
            />
            <FormField
              label={t("membres.view.filters.address")}
              value={advancedDraft.address ?? ""}
              onChange={e => setAdvancedDraft(d => ({ ...d, address: e.target.value }))}
            />
            <SelectField
              label={t("membres.view.filters.country")}
              value={advancedDraft.country ?? ""}
              onValueChange={v => setAdvancedDraft(d => ({ ...d, country: v }))}
              options={countryOptions.map(c => ({ value: c, label: c }))}
              placeholder={t("membres.view.filters.countryPlaceholder")}
              error={countryOptionsError ? t("membres.view.filters.countryLoadError") : undefined}
              // While the fetch is in flight, `options` is still the [] default — without this
              // the field would briefly open onto "no options available" (real answer: unknown
              // yet) before the real list lands. Disabling reads as "wait", which is accurate;
              // the empty-options state below should only ever mean "asked, got zero".
              disabled={countryOptionsLoading}
            />
            <div className="grid grid-cols-2 gap-2">
              <DateField
                label={t("membres.view.filters.birthDateFrom")}
                value={advancedDraft.birthDateFrom ?? ""}
                onChange={v => setAdvancedDraft(d => ({ ...d, birthDateFrom: v }))}
              />
              <DateField
                label={t("membres.view.filters.birthDateTo")}
                value={advancedDraft.birthDateTo ?? ""}
                onChange={v => setAdvancedDraft(d => ({ ...d, birthDateTo: v }))}
              />
            </div>
            <div className="flex justify-end gap-2 pt-0.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => applyAdvanced(EMPTY_ADVANCED)}
                disabled={activeAdvancedCount === 0 && !Object.values(advancedDraft).some(Boolean)}
              >
                {t("membres.view.filters.reset")}
              </Button>
              <Button type="button" size="sm" onClick={() => applyAdvanced(advancedDraft)}>
                {t("membres.view.filters.apply")}
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      <DataTable
        columns={columns}
        data={membres}
        loading={isLoading}
        keyExtractor={(m) => m.id}
        // "Aucun membre enregistré" is only true when nothing is filtering the list — said
        // under an active filter it reads as "your association has no members at all".
        empty={
          search              ? t("membres.view.noResultsFor", { search })
          : hasActiveFilters  ? t("membres.view.noResultsFiltered")
          :                     t("membres.view.noMembers")
        }
        onRowClick={(m) => router.push(`/dashboard/membres/${m.id}`)}
        pagination={result ? {
          page:         result.page,
          totalPages:   result.totalPages,
          total:        result.total,
          limit:        result.limit,
          onPageChange: (p) => setPage(p),
        } : undefined}
      />

      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title={t("membres.actions.add")}
        size="4xl"
        dismissable={false}
      >
        <MembreForm
          onSubmit={handleCreate}
          onCancel={() => setCreateOpen(false)}
          loading={createMutation.isPending}
          isCreate
          actorRole={currentUser.role}
        />
      </Modal>

      <Modal
        open={!!editTarget}
        onOpenChange={(open) => !open && setEditTarget(null)}
        title={t("membres.actions.edit")}
        size="4xl"
        dismissable={false}
      >
        <MembreForm
          defaultValues={editTarget ? {
            firstName: editTarget.firstName,
            lastName:  editTarget.lastName,
            email:     editTarget.email     ?? "",
            phone:     editTarget.phone     ?? "",
            // Sans cette clé, enregistrer depuis la liste postait mobile: "" et effaçait le
            // numéro — même raison que sur la fiche (membre-detail-view.tsx).
            mobile:    editTarget.mobile    ?? "",
            birthDate: editTarget.birthDate ? editTarget.birthDate.split("T")[0] : "",
            status:    editTarget.status,
            typeId:    editTarget.typeId    ?? "",
            civilite:      editTarget.civilite      ?? "",
            sexe:          editTarget.sexe          ?? "",
            groupeSanguin: editTarget.groupeSanguin ?? "",
            allergies:     editTarget.allergies     ?? "",
            photoUrl:      editTarget.photoUrl      ?? "",
            preferredLocale: (editTarget.preferredLocale ?? "") as MembreInput["preferredLocale"],
            spokenLanguage:  (editTarget.spokenLanguage  ?? "") as MembreInput["spokenLanguage"],
            possedeTshirt: editTarget.possedeTshirt === null ? "" : String(editTarget.possedeTshirt) as "true" | "false",
            tailleTshirt:  editTarget.tailleTshirt  ?? "",
            responsableId: editTarget.responsableId ?? "",
            adherentOverride: editTarget.adherentOverride === null ? "" : String(editTarget.adherentOverride) as "true" | "false",
            notes:               editTarget.notes               ?? "",
            imageRightsConsent:  editTarget.imageRightsConsent === null || editTarget.imageRightsConsent === undefined ? "" : String(editTarget.imageRightsConsent) as "true" | "false",
            guardianName:        editTarget.guardianName        ?? "",
            guardianPhone:       editTarget.guardianPhone       ?? "",
            secondGuardianName:  editTarget.secondGuardianName  ?? "",
            secondGuardianPhone: editTarget.secondGuardianPhone ?? "",
          } : undefined}
          onSubmit={handleUpdate}
          onCancel={() => setEditTarget(null)}
          loading={updateMutation.isPending}
          actorRole={currentUser.role}
          isSelf={editTarget?.userId === currentUser.id}
          membreId={editTarget?.id}
          editableCustomFields={editTargetDetail?.editableCustomFields ?? []}
          customFieldsLoading={editTargetDetailLoading}
        />
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={t("membres.actions.deleteConfirmTitle", { name: `${deleteTarget?.firstName} ${deleteTarget?.lastName}` })}
        description={t("membres.view.deleteConfirmDescription")}
        confirmLabel={t("common.delete")}
        loading={deleteMutation.isPending}
        onConfirm={handleDelete}
      />

      <SendEmailModal
        open={emailOpen}
        onOpenChange={setEmailOpen}
      />

      <SendSmsModal
        open={smsOpen}
        onOpenChange={setSmsOpen}
      />

      <MembresStatsModal
        open={statsOpen}
        onOpenChange={setStatsOpen}
        stats={stats}
        showMembership={modules.cotisations}
      />

      <Modal
        open={!!historyTarget}
        onOpenChange={(open) => !open && setHistoryTarget(null)}
        title={historyTarget ? t("membres.view.historyTitle", { name: `${historyTarget.firstName} ${historyTarget.lastName}` }) : t("membres.view.historyTitleDefault")}
        size="md"
      >
        {historyTarget && <MembreActivityLog membreId={historyTarget.id} />}
      </Modal>

      {roleTarget && (
        <ChangeRoleModal
          membre={roleTarget}
          onClose={() => setRoleTarget(null)}
        />
      )}

      {memberCardTarget && (
        <MemberCardModal
          membreId={memberCardTarget.id}
          memberName={`${memberCardTarget.firstName} ${memberCardTarget.lastName}`}
          open={!!memberCardTarget}
          onOpenChange={(open) => !open && setMemberCardTarget(null)}
        />
      )}
    </div>
  )
}
