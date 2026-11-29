import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { stripe, toSubscriptionStatus, subscriptionPeriodEnd, tierForPriceId, getPricingInfo, priceIdFor } from "@/lib/stripe"
import { prisma } from "@/lib/prisma/client"
import { sendEmail } from "@/lib/mail"
import { donConfirmationEmail, boutiqueConfirmationEmail, boutiqueNewOrderAdminEmail, ticketPurchaseEmail, subscriptionPaymentFailedEmail, formwiseSubscriptionPaymentConfirmedEmail } from "@/lib/email"
import { notifyEventRegistration } from "@/lib/evenement-notify"
import { generateRecuFiscalForDon } from "@/lib/pdf/recu-fiscal"
import { buildDocumentPdf } from "@/lib/pdf/document-pdf"
import { nextBoutiqueReceiptNumber } from "@/lib/document-numbering"
import { bookBoutiqueOrderIncome } from "@/lib/boutique/book-income"
import { resolveBoutiqueResponsable } from "@/lib/boutique/responsable"
import { notifyDonResponsable, notifyNewAddonDonations } from "@/lib/dons/notify"
import { bookAddonDonationIncome } from "@/lib/dons/book-income"
import { pusherServer } from "@/lib/pusher-server"
import { writeActivityLog } from "@/lib/activity-log"
import { resolveEmailBranding, memberLimitForPlan } from "@/lib/plan-limits"
import { endFullAccessTrial } from "@/lib/full-access-trial"
import { planFromTier, planLabel } from "@/lib/plan-tier"
import { recordCotisationPayment, sendCotisationPaymentConfirmation, CotisationOverpaymentError, removeRefundedCotisationPaymentsByReference } from "@/lib/cotisation-payments"
import { deriveCotisationStatus } from "@/lib/cotisation-status"
// Imported as a value, not `import type`: the charge.refunded branch below needs
// Stripe.errors to tell a genuinely missing resource from a transient API failure.
import Stripe from "stripe"
import { resolveExerciceForDate } from "@/lib/finance/exercice"
import { getOrCreateDefaultCategory } from "@/lib/finance/resolve-default-category"
import { eligibleReceiptAmount } from "@/lib/receipt-eligibility"
import { APP_URL } from "@/lib/env"
import {
  isDonationSubscriptionEvent, handleDonationSubscriptionCheckout, handleDonationSubscriptionSynced,
  handleDonationSubscriptionDeleted, handleDonationInvoicePaid, tryHandleDonationInvoicePaymentFailed,
} from "@/lib/webhook/donation-subscriptions"
import {
  isCotisationSubscriptionEvent, handleCotisationSubscriptionCheckout, handleCotisationSubscriptionSynced,
  handleCotisationSubscriptionDeleted, handleCotisationInvoicePaid, tryHandleCotisationInvoicePaymentFailed,
} from "@/lib/webhook/cotisation-subscriptions"
import { createEvenementDonation, parseEvenementDonations } from "@/lib/webhook/evenement-addons"
import { createEvenementProductPurchase } from "@/lib/webhook/evenement-products"
import { handleMembershipOneOffCheckout } from "@/lib/webhook/membership-forms"
import { handleAdhesionCompletion } from "@/lib/webhook/adhesion-completion"
import { handleMembershipMultiCheckout } from "@/lib/webhook/membership-multi"
import { notifyMembershipSignup } from "@/lib/webhook/membership-notify"
import { grantMembrePortalAccess } from "@/lib/membre-access"
import { isTrialExpiry, handleTrialWillEnd, handleTrialExpired } from "@/lib/webhook/platform-trial"
import {
  isMembershipInstallmentEvent, handleMembershipInstallmentCheckout, handleInstallmentInvoicePaid,
  tryHandleInstallmentInvoicePaymentFailed, handleMembershipInstallmentDeleted,
} from "@/lib/webhook/membership-installments"
import { reportError } from "@/lib/monitoring"
import { applyConnectSubscriptionInvoiceFee, reconcileConnectChargeStripeFee, FEE_EXPENSE_DESCRIPTIONS } from "@/lib/webhook/connect-stripe-fee"

// This API version moved the subscription id off Invoice's top level and onto
// invoice.parent.subscription_details.subscription — same helper as donation-subscriptions.ts
// and cotisation-subscriptions.ts, duplicated locally rather than shared (same convention
// those two modules already use for it).
function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const sub = invoice.parent?.subscription_details?.subscription
  return typeof sub === "string" ? sub : sub?.id ?? null
}

// Fixed platform-level inbox, not per-association — same convention as
// SECURITY_ALERT_EMAIL in src/lib/security-alerts.ts.
const FORMWISE_BILLING_NOTIFICATION_EMAIL = process.env.FORMWISE_BILLING_NOTIFICATION_EMAIL

export const dynamic = "force-dynamic"

export async function POST(req: Request) {
  const body      = await req.text()
  const signature = req.headers.get("stripe-signature") ?? ""

  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(body, signature, process.env.STRIPE_WEBHOOK_SECRET!)
  } catch {
    return NextResponse.json({ error: "Signature invalide" }, { status: 400 })
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const sess            = event.data.object as Stripe.Checkout.Session
      const cotisationId    = sess.metadata?.cotisationId
      const orderId         = sess.metadata?.orderId
      const donId           = sess.metadata?.donId
      const commandeId      = sess.metadata?.commandeId
      // Stored on the Income row so a later `charge.refunded` event can find and
      // reverse the exact record it created, instead of matching on description text.
      const paymentIntentId = typeof sess.payment_intent === "string" ? sess.payment_intent : sess.payment_intent?.id ?? null

      // A recurring donation's Checkout Session — routed to its own module (see the file
      // for why this can't reuse the donId branch below: no DB row exists yet to carry an
      // id in metadata, since a Subscription id doesn't exist until Stripe mints it here).
      if (sess.mode === "subscription" && sess.metadata?.kind === "donation") {
        await handleDonationSubscriptionCheckout(sess)
        break
      }

      // A recurring membership signup's Checkout Session — same reasoning as the donation
      // branch above: no Membre exists yet to carry an id in metadata, since it's only
      // created once Stripe mints a real subscription id (see
      // src/lib/webhook/cotisation-subscriptions.ts).
      if (sess.mode === "subscription" && sess.metadata?.kind === "cotisation") {
        await handleCotisationSubscriptionCheckout(sess)
        break
      }

      // A one-off (non-recurring) paid membership tier — same reasoning as the two branches
      // above: no Membre exists yet to carry an id in metadata, so identity rides through
      // Stripe metadata instead (see src/lib/webhook/membership-forms.ts). Unlike a one-off
      // Don, there's no pre-created row to flip paidAt on below.
      if (sess.mode === "payment" && sess.metadata?.kind === "membership-oneoff") {
        await handleMembershipOneOffCheckout(sess)
        break
      }

      // The one-off "complete your adhésion" link (src/app/[slug]/complete-adhesion/[token])
      // — a self-registered Membre with no real Cotisation finishing/paying their adhésion.
      // Unlike every branch above, the Membre already exists and is updated, not created —
      // see src/lib/webhook/adhesion-completion.ts's header comment for why this is a
      // deliberately separate, isolated module instead of another case of the branch above.
      if (sess.mode === "payment" && sess.metadata?.kind === "adhesion-completion") {
        await handleAdhesionCompletion(sess)
        break
      }

      // A paid multi-registrant MembershipForm submission — the draft referenced by
      // metadata.draftId already carries every registrant's identity (see checkout/route.ts
      // and src/lib/webhook/membership-multi.ts), so unlike the branches above there's
      // nothing to reconstruct from Stripe metadata alone.
      if (sess.mode === "payment" && sess.metadata?.kind === "membership-multi") {
        await handleMembershipMultiCheckout(sess)
        break
      }

      // A ONE_OFF membership tier paid in installments — same reasoning as the two
      // subscription branches above, no Membre exists yet to carry an id in metadata.
      if (sess.mode === "subscription" && sess.metadata?.kind === "membership-installment") {
        await handleMembershipInstallmentCheckout(sess)
        break
      }

      if (commandeId) {
        const paidAt = new Date()

        const commande = await prisma.boutiqueCommande.findUnique({
          where:   { id: commandeId },
          include: {
            membre:      { select: { firstName: true, lastName: true, userId: true, user: { select: { email: true } } } },
            // guestName/guestEmail are already selected by default (no `select` on the
            // top-level query) — kept here as a pointer for readers looking for the
            // anonymous-storefront-checkout path.
            association: { select: { id: true, name: true, slug: true, address: true, city: true, siren: true, website: true, iban: true, bic: true, plan: true, customBrandingEnabled: true, logoUrl: true } },
            items:       {
              include: {
                produit:  { select: { name: true } },
                variante: { select: { label: true } },
              },
            },
          },
        })

        let claimed = false
        let receiptNumber = ""
        const buyerLabel = commande?.membre
          ? `${commande.membre.firstName} ${commande.membre.lastName}`
          : commande?.guestName ?? null

        if (commande && commande.status === "PENDING") {
          // Best-effort: link to whichever exercice covers today's date, but never block —
          // the payment already happened on Stripe's side, there's no user to show an error
          // to, and the early-closure rule on exercice closing means this can basically only
          // land in an open period anyway (see PATCH /finances/exercices/[id]).
          const exercice = await resolveExerciceForDate(commande.associationId, paidAt)

          // Claim (PENDING → PAID), receipt numbering, and Income booking all happen inside
          // one interactive transaction so a receiptNumber collision — or any other failure —
          // rolls the status flip back too. Without this, a failure after an unprotected
          // claim left the commande stuck as PAID with no Income row, no receiptNumber, and
          // no way to recover on webhook redelivery (the claim would just see status !=
          // PENDING and skip everything again). Retried up to 5x on unique-constraint
          // collision, same pattern as the Devis/Facture numbering call sites.
          for (let attempt = 0; attempt < 5; attempt++) {
            const candidateNumber = await nextBoutiqueReceiptNumber(commande.associationId)
            try {
              claimed = await prisma.$transaction(async tx => {
                // Atomic conditional update: only the first of any concurrent/duplicate
                // webhook deliveries for this commande will match and flip the status,
                // preventing a duplicate Income row from a race between two "PAID" transitions.
                const { count } = await tx.boutiqueCommande.updateMany({
                  where: { id: commandeId, status: "PENDING" },
                  data:  { status: "PAID", receiptNumber: candidateNumber, paidAt },
                })
                if (count === 0) return false

                await bookBoutiqueOrderIncome(tx, {
                  associationId: commande.associationId,
                  exerciceId:    exercice?.status === "OUVERT" ? exercice.id : null,
                  membreId:      commande.membreId,
                  commandeId:    commande.id,
                  items:         commande.items.map(item => ({ quantity: item.quantity, unitPrice: item.unitPrice, categoryId: item.categoryId, produitName: item.produit.name })),
                  shippingCost:         commande.shippingCost,
                  shippingCarrierLabel: commande.shippingCarrierLabel,
                  buyerLabel,
                  paymentMethod: "STRIPE",
                  paidAt,
                  reference:     paymentIntentId,
                })
                return true
              })
              receiptNumber = candidateNumber
              break
            } catch (err) {
              if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002" && attempt < 4) continue
              throw err
            }
          }
        }

        if (commande && claimed) {
          // Email confirmation to the buyer — a logged-in member or an anonymous storefront
          // guest (source = STOREFRONT/EVENEMENT, no Membre attached) — with the receipt PDF
          // attached when it builds cleanly.
          const recipientEmail = commande.membre?.user?.email ?? commande.guestEmail
          const recipientFirstName = commande.membre?.firstName ?? commande.guestName?.split(" ")[0] ?? "Client"
          if (recipientEmail) {
            // A guest has no portal account to link to — send them to the public site
            // homepage instead of the member portal's order history.
            const portalUrl = commande.membre
              ? `${APP_URL}/portal/${commande.association.slug}/boutique/commandes`
              : commande.trackingToken
                ? `${APP_URL}/${commande.association.slug}/boutique/pedido/${commande.trackingToken}`
                : `${APP_URL}/${commande.association.slug}`

            let pdfAttachment: { filename: string; content: Buffer } | undefined
            try {
              const pdf = await buildDocumentPdf({
                kind:           "BOUTIQUE",
                number:         receiptNumber,
                issueDate:      commande.createdAt,
                secondaryLabel: "Payé le",
                secondaryDate:  paidAt,
                association: { ...commande.association, ...(await resolveEmailBranding(commande.associationId)) },
                fournisseur: {
                  companyName: buyerLabel ?? recipientFirstName,
                  address: null, city: null, postalCode: null, siret: null, vatNumber: null,
                },
                items: commande.items.map(i => ({
                  description: `${i.produit.name} – ${i.variante.label}`,
                  quantity:    i.quantity,
                  unitPrice:   i.unitPrice / 100,
                  vatRate:     0,
                  discount:    0,
                })),
                subtotal:       commande.totalAmount / 100,
                vatAmount:      0,
                discountAmount: 0,
                total:          commande.totalAmount / 100,
                amountPaid:     commande.totalAmount / 100,
                notes:          commande.note,
                paymentTerms:   "Payé par carte bancaire (en ligne).",
              })
              pdfAttachment = { filename: `recu-${receiptNumber}.pdf`, content: pdf }
            } catch (err) {
              reportError(err, { area: "webhook", action: "webhook.boutique-receipt-pdf", extra: { associationId: commande.associationId, commandeId: commande.id, stripeEventId: event.id } })
            }

            sendEmail({
              ...boutiqueConfirmationEmail({
                firstName:       recipientFirstName,
                email:           recipientEmail,
                associationName: commande.association.name,
                totalAmount:     commande.totalAmount,
                paidAt,
                items: commande.items.map(i => ({
                  name:      `${i.produit.name} – ${i.variante.label}`,
                  quantity:  i.quantity,
                  unitPrice: i.unitPrice,
                })),
                portalUrl,
                branding: await resolveEmailBranding(commande.associationId),
              }),
              attachments: pdfAttachment ? [pdfAttachment] : undefined,
            }, { associationId: commande.associationId, membreId: commande.membreId ?? undefined, source: "TRANSACTION", sourceId: commande.id })
              .catch(error => reportError(error, { area: "email", action: "webhook.boutique-confirmation-email", extra: { associationId: commande.associationId, commandeId: commande.id, stripeEventId: event.id } }))
          }

          // Push notification + email to association admins
          const admins = await prisma.user.findMany({
            where:  { associationId: commande.associationId, role: { in: ["ADMIN", "PRESIDENT", "TRESORIER", "SECRETAIRE"] }, active: true },
            select: { id: true, email: true },
          })
          if (admins.length) {
            const memberName = commande.membre?.firstName ?? commande.guestName ?? "Un invité"
            await prisma.notification.createMany({
              data: admins.map(a => ({
                userId: a.id,
                title:  "Nouvelle commande boutique",
                body:   `${memberName} a passé une commande de ${(commande.totalAmount / 100).toFixed(2)} €`,
                link:   `/dashboard/boutique?tab=commandes&commandeId=${commande.id}`,
                scope:  "GESTION",
              })),
              skipDuplicates: true,
            })
            await pusherServer.trigger(`private-association-${commande.associationId}`, "new-notification", {}).catch(() => {})
          }

          // Once a responsable is configured (src/app/api/boutique/settings/route.ts), only
          // they get the e-mail alert — avoids spamming every ADMIN/PRESIDENT/TRESORIER/
          // SECRETAIRE once an association has deliberately picked one person for this. No
          // responsable configured yet → unchanged fallback (broadcast, same as before, hence
          // still gated on `admins.length`). Independent of the in-app bell Notification above,
          // which stays a broadcast either way — a configured responsable outside those 4
          // roles must still get the e-mail even when `admins` comes back empty.
          const dashboardUrl    = `${APP_URL}/dashboard/boutique?tab=commandes&commandeId=${commande.id}`
          const emailItems      = commande.items.map(i => ({ name: `${i.produit.name} – ${i.variante.label}`, quantity: i.quantity, unitPrice: i.unitPrice }))
          const responsable     = await resolveBoutiqueResponsable(commande.associationId)
          const emailRecipients = responsable ? [{ email: responsable.email }] : admins
          for (const recipient of emailRecipients) {
            if (!recipient.email) continue
            // Logged via `context` (status SENT/FAILED on EmailMessage) instead of a bare
            // .catch swallow — the whole point of this email is "the admin finds out", so
            // a silent Resend failure here must stay diagnosable, not disappear.
            sendEmail(boutiqueNewOrderAdminEmail({
              email:           recipient.email,
              associationName: commande.association.name,
              buyerLabel:      buyerLabel ?? "Un invité",
              totalAmount:     commande.totalAmount,
              items:           emailItems,
              paymentStatusLabel: "Payée",
              dashboardUrl,
              branding:        await resolveEmailBranding(commande.associationId),
            }), { associationId: commande.associationId, source: "BOUTIQUE_ADMIN_ALERT", sourceId: commande.id })
              .catch(error => reportError(error, { area: "email", action: "webhook.boutique-admin-alert-email", extra: { associationId: commande.associationId, commandeId: commande.id, stripeEventId: event.id } }))
          }
        }
      } else if (cotisationId) {
        const paidAt = new Date()
        // Atomic conditional update: only the first of any concurrent/duplicate webhook
        // deliveries for this cotisation will match, preventing a duplicate payment/Income
        // row from a race between two "PAYE" transitions. Re-sets stripeSessionId to its
        // already-current value — a no-op in effect, just a field the update needs to touch.
        const { count } = await prisma.cotisation.updateMany({
          where: { id: cotisationId, status: { not: "PAYE" } },
          data:  { stripeSessionId: sess.id },
        })
        if (count === 0) break

        const existingCotisation = await prisma.cotisation.findUnique({
          where:  { id: cotisationId },
          select: { associationId: true, amount: true },
        })
        if (!existingCotisation) break

        // Use what Stripe actually charged (locked in at checkout session creation), not
        // the cotisation's current `amount` — an admin could have edited the price while
        // the checkout session was still open, which would otherwise record an Income
        // that doesn't match the real payment.
        const chargedAmount = sess.amount_total != null ? sess.amount_total / 100 : Number(existingCotisation.amount)

        // Best-effort exercice link — never blocks, same reasoning as the boutique branch above.
        const exercice = await resolveExerciceForDate(existingCotisation.associationId, paidAt)

        try {
          const cotisation = await prisma.$transaction((tx) => recordCotisationPayment(tx, {
            associationId: existingCotisation.associationId,
            cotisationId,
            amount:        chargedAmount,
            method:        "En ligne",
            paidAt,
            source:        "STRIPE",
            reference:     paymentIntentId,
            exerciceId:    exercice?.status === "OUVERT" ? exercice.id : null,
          }))

          await sendCotisationPaymentConfirmation(cotisation, chargedAmount)

          await writeActivityLog({
            associationId: cotisation.associationId,
            action:        "COTISATION_PAID",
            entity:        "Cotisation",
            entityId:      cotisationId,
            label:         `${cotisation.membre.firstName} ${cotisation.membre.lastName} — ${cotisation.year}`,
            metadata:      { amount: chargedAmount },
          })

          // Adhésion remplie par un gestionnaire (admin-registration/route.ts) : le Membre
          // existe sans compte, et ce paiement — via le lien public tokenisé — est le moment
          // où la personne rejoint vraiment. On lui crée donc son accès portail (email
          // d'identifiants, mot de passe modifiable) et on notifie les gestionnaires, comme
          // une inscription self-service le fait au checkout. Le garde membre.userId == null
          // exclut naturellement tous les autres chemins : un paiement portail ou une
          // inscription publique ont toujours déjà un compte à ce stade.
          // .catch(null) : le paiement est déjà enregistré à ce stade — un pépin sur cette
          // lecture de confort ne doit ni faire échouer le webhook ni provoquer un retry
          // Stripe (qui ré-enregistrerait un paiement partiel).
          const paidCot = await prisma.cotisation.findUnique({
            where:  { id: cotisationId },
            select: {
              membershipForm: { select: { title: true, adminNotificationEmail: true } },
              membre:         { select: { id: true, firstName: true, lastName: true, email: true, userId: true } },
              association:    { select: { name: true, slug: true, plan: true, customBrandingEnabled: true, logoUrl: true } },
            },
          }).catch(error => {
            reportError(error, { area: "webhook", action: "webhook.cotisation-paid-lookup", extra: { associationId: existingCotisation.associationId, cotisationId, stripeEventId: event.id } })
            return null
          })
          if (paidCot && paidCot.membre.email && !paidCot.membre.userId) {
            await grantMembrePortalAccess({
              membre:        paidCot.membre,
              associationId: existingCotisation.associationId,
              actorId:       null,
              association:   paidCot.association,
            }).catch(error => reportError(error, { area: "webhook", action: "webhook.cotisation-grant-portal-access", extra: { associationId: existingCotisation.associationId, cotisationId, stripeEventId: event.id } }))
            if (paidCot.membershipForm) {
              await notifyMembershipSignup({
                associationId:          existingCotisation.associationId,
                formTitle:              paidCot.membershipForm.title,
                adminNotificationEmail: paidCot.membershipForm.adminNotificationEmail,
                memberNames:            [`${paidCot.membre.firstName} ${paidCot.membre.lastName}`],
                amount:                 chargedAmount,
                primaryMembreId:        paidCot.membre.id,
              }).catch(error => reportError(error, { area: "webhook", action: "webhook.cotisation-notify-signup", extra: { associationId: existingCotisation.associationId, cotisationId, stripeEventId: event.id } }))
            }
          }
        } catch (err) {
          if (err instanceof CotisationOverpaymentError) {
            // Stripe already captured the charge — there's no "reject" available at this
            // point, only a rare race (an admin recorded a manual payment while this
            // checkout session was still open for the old, larger remaining balance).
            // recordCotisationPayment's transaction rolled back entirely on the throw, so
            // without this the money would be captured by Stripe but show up nowhere in the
            // app at all. Recorded as a plain Income (not linked to a CotisationPayment,
            // since crediting it there would just push amountPaid past the total again) so
            // it's at least visible for reconciliation, and flagged to finance-role admins
            // as an active notification rather than left buried in the activity log — real
            // money moved and someone needs to follow up with the member.
            await prisma.income.create({
              data: {
                associationId: existingCotisation.associationId,
                amount:        chargedAmount,
                description:   `Cotisation ${cotisationId} — payée en trop via Stripe, à vérifier`,
                source:        "STRIPE",
                status:        "PAID",
                date:          paidAt,
                reference:     paymentIntentId,
              },
            })

            await writeActivityLog({
              associationId: existingCotisation.associationId,
              action:        "COTISATION_PAYMENT_OVERPAID_STRIPE",
              entity:        "Cotisation",
              entityId:      cotisationId,
              metadata:      { chargedAmount, remainingAtCapture: err.remaining, paymentIntentId },
            })

            const admins = await prisma.user.findMany({
              where:  { associationId: existingCotisation.associationId, role: { in: ["ADMIN", "PRESIDENT", "TRESORIER"] }, active: true },
              select: { id: true },
            })
            if (admins.length) {
              const amountLabel = chargedAmount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
              await prisma.notification.createMany({
                data: admins.map(a => ({
                  userId: a.id,
                  title:  "Cotisation payée en trop",
                  body:   `Un paiement Stripe de ${amountLabel} a été reçu pour une cotisation déjà réglée entre-temps (probablement un paiement manuel enregistré pendant que le membre payait en ligne). Vérifiez et contactez le membre si besoin.`,
                  link:   "/dashboard/cotisations",
                  scope:  "GESTION",
                })),
                skipDuplicates: true,
              })
              await pusherServer.trigger(`private-association-${existingCotisation.associationId}`, "new-notification", {}).catch(() => {})
            }
            break
          }
          throw err
        }
      } else if (orderId) {
        const paidAt = new Date()
        // Atomic conditional update: only the first of any concurrent/duplicate webhook
        // deliveries for this order will match and flip ticketPaidAt, preventing a
        // duplicate Income row from a race between two "paid" transitions.
        const { count: ticketsClaimed } = await prisma.participation.updateMany({
          where: { orderId, ticketPaidAt: null },
          data:  { ticketPaidAt: paidAt, stripeSessionId: sess.id },
        })
        if (ticketsClaimed === 0) break

        const tickets = await prisma.participation.findMany({
          where:   { orderId },
          include: {
            ticketType: { select: { price: true, receiptMode: true, ineligibleAmount: true } },
            evenement: {
              select: {
                title:        true,
                price:        true,
                date:         true,
                location:     true,
                associationId: true,
                adminNotificationEmail: true,
                association:  { select: { name: true, slug: true, plan: true, customBrandingEnabled: true, logoUrl: true, canIssueTaxReceipts: true } },
              },
            },
          },
        })
        // The buyer is whichever ticket in the order is tied to the logged-in member —
        // that's who receives the purchase confirmation email, same as the checkout flow.
        const buyerTicket = tickets.find(t => t.membreId) ?? tickets[0]
        if (buyerTicket?.evenement) {
          const evenement  = buyerTicket.evenement
          const quantity   = tickets.length
          // Each seat's own ticket type (once the event has any) drives its amount — a
          // mixed-tier order (e.g. one free seat, one paid) can no longer be split evenly
          // across the order the way a flat single-price order always could. Falls back to
          // the event's current price for untiered tickets, same acceptable-risk trade-off
          // the flat-price path already made: an admin could have edited the price while
          // the checkout session was still open. This amount also drives later self-service
          // refunds (cancel-ticket route), so getting it wrong here can make a refund
          // attempt exceed what was ever charged.
          // Préfère le montant déjà snapshotté à l'inscription (voir inscription/route.ts) —
          // recalculer depuis le prix de tarif ignorerait silencieusement tout code promo
          // appliqué au checkout. Ne retombe sur le prix de tabale que pour les billets d'avant
          // ce snapshot (amount encore null) — même compromis que le fallback evenement.price déjà
          // accepté ci-dessus.
          const ticketAmounts = new Map(tickets.map(t => [t.id, t.amount != null ? Number(t.amount) : Number(t.ticketType?.price ?? evenement.price ?? 0)]))
          const totalAmount   = [...ticketAmounts.values()].reduce((sum, a) => sum + a, 0)

          // Best-effort exercice link — never blocks, same reasoning as the other branches.
          const exercice = await resolveExerciceForDate(evenement.associationId, paidAt)

          // Snapshotted from each seat's tier at the moment of payment (see
          // Participation.receiptMode in schema.prisma) — an admin editing the tier's receipt
          // settings later must not retroactively change what receipt an already-paid ticket gets.
          await prisma.$transaction(
            tickets.map(t => {
              const amount      = ticketAmounts.get(t.id)!
              const receiptMode = t.ticketType?.receiptMode ?? "NONE"
              const deductibleAmount = eligibleReceiptAmount(amount, receiptMode, t.ticketType?.ineligibleAmount != null ? Number(t.ticketType.ineligibleAmount) : null)
              return prisma.participation.update({ where: { id: t.id }, data: { amount, receiptMode, deductibleAmount } })
            }),
          )

          // Embedded donation extra(s) chosen alongside the ticket — only ever present for a
          // single-attendee order (see inscription/route.ts), created only now that Stripe has
          // actually confirmed payment, mirroring createMembershipAddonPurchases's own
          // Stripe-webhook timing.
          const donations = parseEvenementDonations(sess.metadata?.donations)
          if (donations.length > 0) {
            const createdDonations = await prisma.$transaction(async (tx) => {
              const created = await createEvenementDonation(tx, {
                associationId: evenement.associationId,
                firstName: buyerTicket.firstName, lastName: buyerTicket.lastName, email: buyerTicket.email!,
                donations,
                canIssueTaxReceipts: evenement.association?.canIssueTaxReceipts ?? false,
              })
              await bookAddonDonationIncome(tx, {
                associationId:  evenement.associationId,
                donorFirstName: buyerTicket.firstName,
                donorLastName:  buyerTicket.lastName,
                donations:      created,
                reference:      paymentIntentId,
              })
              return created
            })
            notifyNewAddonDonations(evenement.associationId, `${buyerTicket.firstName} ${buyerTicket.lastName}`, createdDonations)
          }

          // Boutique products chosen alongside the ticket — only ever present for a
          // single-attendee order (see inscription/route.ts), decremented from stock only now
          // that Stripe has actually confirmed payment. A failure here never blocks the
          // ticket itself, which is already paid — same "money already moved" reasoning as
          // createMembershipFormProductPurchase.
          try {
            const productResult = await createEvenementProductPurchase({
              associationId:   evenement.associationId,
              participationId: buyerTicket.id,
              membreId:        buyerTicket.membreId,
              guestName:       `${buyerTicket.firstName} ${buyerTicket.lastName}`,
              guestEmail:      buyerTicket.email,
              paymentIntentId,
              productsJson:    sess.metadata?.products,
            })
            if (productResult?.flaggedOversells.length) {
              const admins = await prisma.user.findMany({
                where:  { associationId: evenement.associationId, role: { in: ["ADMIN", "PRESIDENT"] }, active: true },
                select: { id: true },
              })
              if (admins.length) {
                await prisma.notification.createMany({
                  data: admins.map(a => ({
                    userId: a.id,
                    title:  "Vente boutique en rupture de stock lors d'un événement",
                    body:   `${buyerTicket.firstName} ${buyerTicket.lastName} a payé pour ${productResult.flaggedOversells.length} produit(s) boutique devenu(s) indisponible(s) entre-temps. Le montant a été encaissé — contactez le participant pour convenir d'un arrangement.`,
                    link:   "/dashboard/boutique",
                    scope:  "GESTION",
                  })),
                  skipDuplicates: true,
                })
                await pusherServer.trigger(`private-association-${evenement.associationId}`, "new-notification", {}).catch(() => {})
              }
            }
          } catch (err) {
            reportError(err, { area: "webhook", action: "webhook.evenement-products", extra: { associationId: evenement.associationId, orderId, checkoutSessionId: sess.id, stripeEventId: event.id } })
            const admins = await prisma.user.findMany({
              where:  { associationId: evenement.associationId, role: { in: ["ADMIN", "PRESIDENT"] }, active: true },
              select: { id: true },
            })
            if (admins.length) {
              await prisma.notification.createMany({
                data: admins.map(a => ({
                  userId: a.id,
                  title:  "Vente boutique non enregistrée lors d'un événement",
                  body:   `${buyerTicket.firstName} ${buyerTicket.lastName} a payé pour des produits boutique, mais l'achat n'a pas pu être enregistré automatiquement. Le billet lui-même est bien confirmé — vérifiez et enregistrez la vente manuellement si besoin.`,
                  link:   "/dashboard/boutique",
                  scope:  "GESTION",
                })),
                skipDuplicates: true,
              })
              await pusherServer.trigger(`private-association-${evenement.associationId}`, "new-notification", {}).catch(() => {})
            }
          }

          // One Income row per seat (not a single lump sum) so cancelling a single
          // companion later can remove just that seat's revenue without touching the rest.
          const ticketCategoryId = await getOrCreateDefaultCategory(prisma, evenement.associationId, "evenements")
          await prisma.income.createMany({
            data: tickets.map(t => ({
              associationId:   evenement.associationId,
              exerciceId:      exercice?.status === "OUVERT" ? exercice.id : null,
              memberId:        t.membreId,
              participationId: t.id,
              categoryId:      ticketCategoryId,
              amount:          ticketAmounts.get(t.id)!,
              description:     `Billet (Stripe) — ${evenement.title} — ${t.firstName} ${t.lastName}`,
              paymentMethod:   "STRIPE",
              source:          "STRIPE",
              status:          "PAID",
              date:            paidAt,
              reference:       paymentIntentId,
            })),
          })
          await writeActivityLog({
            associationId: evenement.associationId,
            action:        "TICKET_PAID",
            entity:        "Participation",
            entityId:      buyerTicket.id,
            label:         evenement.title,
            metadata:      { quantity, amount: totalAmount, stripeSessionId: sess.id },
          })
          if (evenement.association) {
            const assoc = evenement.association
            const portalUrl = `${APP_URL}/portal/${assoc.slug}/evenements`
            const branding = await resolveEmailBranding(evenement.associationId)
            // A member's own ticket is already cancellable from the authenticated portal,
            // so a Portal order (some ticket tied to a membreId) still gets a single
            // combined confirmation sent to the buyer, same as before. A public order (no
            // membreId on any ticket) can have several attendees with their own emails and
            // its per-seat cancellation link (src/app/api/public/cancel-ticket/[token]/route.ts)
            // is self-service per attendee, so each of them gets their own confirmation
            // email with their own cancel link instead of one shared email.
            const isPublicOrder = tickets.every(t => !t.membreId)
            const ticketQrFor = (t: (typeof tickets)[number]) => t.ticketToken
              ? {
                  name:     `${t.firstName} ${t.lastName}`,
                  imageUrl: `${APP_URL}/api/public/billet/${t.ticketToken}/qr`,
                  pageUrl:  `${APP_URL}/billet/${t.ticketToken}`,
                }
              : null
            // Awaited (not fire-and-forget) — a serverless webhook handler can have its
            // execution frozen right after it responds, which would otherwise risk some
            // of these emails never actually going out.
            if (isPublicOrder) {
              await Promise.allSettled(tickets.filter(t => t.email).map(t => sendEmail(ticketPurchaseEmail({
                firstName:       t.firstName,
                email:           t.email!,
                associationName: assoc.name,
                eventTitle:      evenement.title,
                eventDate:       evenement.date,
                eventLocation:   evenement.location,
                amount:          ticketAmounts.get(t.id)!,
                quantity:        1,
                paidAt,
                portalUrl,
                cancelUrl:       t.cancelToken ? `${APP_URL}/annulation/${t.cancelToken}` : undefined,
                ticketQrs:       ticketQrFor(t) ? [ticketQrFor(t)!] : undefined,
                branding,
              }), { associationId: evenement.associationId, source: "TRANSACTION", sourceId: orderId })
                .catch(error => reportError(error, { area: "email", action: "webhook.ticket-purchase-email", extra: { associationId: evenement.associationId, orderId, stripeEventId: event.id } }))))
            } else if (buyerTicket.email) {
              // The buyer's single combined email carries every seat's QR (theirs + their
              // guests') — guests may have no email of their own, and the party typically
              // arrives together with the buyer's phone.
              const allQrs = tickets.map(ticketQrFor).filter((qr): qr is NonNullable<typeof qr> => qr !== null)
              await sendEmail(ticketPurchaseEmail({
                firstName:       buyerTicket.firstName,
                email:           buyerTicket.email,
                associationName: assoc.name,
                eventTitle:      evenement.title,
                eventDate:       evenement.date,
                eventLocation:   evenement.location,
                amount:          totalAmount,
                quantity,
                paidAt,
                portalUrl,
                cancelUrl:       undefined,
                ticketQrs:       allQrs.length ? allQrs : undefined,
                branding,
              }), { associationId: evenement.associationId, membreId: buyerTicket.membreId ?? undefined, source: "TRANSACTION", sourceId: orderId })
                .catch(error => reportError(error, { area: "email", action: "webhook.ticket-purchase-email", extra: { associationId: evenement.associationId, orderId, stripeEventId: event.id } }))
            }
          }

          // This is the "a ticket sold" moment — the paid path deliberately notifies from
          // here rather than from the route that opened the checkout session, which only
          // ever means someone *started* paying. Outside the `evenement.association` block
          // above so a missing association relation costs the confirmation emails but not
          // the organizer's own notification. Awaited for the same reason as those emails.
          await notifyEventRegistration({
            associationId:  evenement.associationId,
            evenementId:    buyerTicket.evenementId,
            eventTitle:     evenement.title,
            eventDate:      evenement.date,
            attendeeNames:  tickets.map(t => `${t.firstName} ${t.lastName}`),
            amount:         totalAmount,
            adminNotificationEmail: evenement.adminNotificationEmail,
            membreId:       buyerTicket.membreId ?? undefined,
          }).catch(error => reportError(error, { area: "webhook", action: "webhook.ticket-notify-registration", extra: { associationId: evenement.associationId, orderId, stripeEventId: event.id } }))
        }
      } else if (donId) {
        const paidAt = new Date()
        // Atomic conditional update: only the first of any concurrent/duplicate webhook
        // deliveries for this don will match and flip paidAt, preventing a duplicate
        // Income row (and a duplicate fiscal receipt number) from a race between two
        // "paid" transitions.
        const { count: donClaimed } = await prisma.don.updateMany({
          where: { id: donId, paidAt: null },
          data:  { paidAt, stripeSessionId: sess.id },
        })
        if (donClaimed === 0) break

        const don = await prisma.don.findUnique({
          where:   { id: donId },
          include: {
            association: { select: { id: true, name: true, address: true, city: true, siren: true, rna: true, canIssueTaxReceipts: true, objet: true, organismeCategory: true, organismeCategoryDetail: true, plan: true, customBrandingEnabled: true, logoUrl: true } },
          },
        })
        if (!don) break

        // Snapshotted onto the Don at creation time (see schema.prisma) — standalone dons
        // (no tier) keep the prior behavior of always receipting when the association can
        // issue them.
        const issueReceipt = don.receiptMode !== "NONE"

        // Best-effort exercice link — never blocks, same reasoning as the other branches.
        const exercice = await resolveExerciceForDate(don.associationId, paidAt)
        // No signal distinguishes mécénat (7542) / parrainage avec contrepartie (7063) from an
        // ordinary cash donation today — every automatically-created Don defaults to "dons"
        // (75411); a treasurer reclassifies manually when a specific gift is actually one of
        // those (see the category-standardization plan).
        const donCategoryId = await getOrCreateDefaultCategory(prisma, don.associationId, "dons")

        await prisma.income.create({
          data: {
            associationId: don.associationId,
            exerciceId:    exercice?.status === "OUVERT" ? exercice.id : null,
            donId:         don.id,
            categoryId:    donCategoryId,
            amount:        don.amount,
            // "anonymous" ne masque qu'un éventuel futur affichage public, jamais la
            // comptabilité interne — l'association doit toujours savoir qui a donné.
            description:   `Don de ${don.donorType === "COMPANY" ? (don.companyName ?? don.firstName) : `${don.firstName} ${don.lastName}`}`,
            paymentMethod: "STRIPE",
            source:        "STRIPE",
            status:        "PAID",
            date:          paidAt,
            reference:     paymentIntentId,
          },
        })

        if (don.email) {
          const assoc = don.association
          let pdfAttachment: { filename: string; content: Buffer } | undefined

          if (assoc.canIssueTaxReceipts && issueReceipt) {
            const updatedDon = await prisma.don.findUnique({ where: { id: donId } })
            if (updatedDon) {
              try {
                const pdf = await generateRecuFiscalForDon(updatedDon, assoc)
                pdfAttachment = {
                  filename: `recu-fiscal-${updatedDon.receiptNumber ?? donId}.pdf`,
                  content:  pdf,
                }
              } catch (err) {
                // Previously swallowed silently — the confirmation email still goes out
                // below without the attachment, but the donor then never gets a receipt
                // and nobody notices unless they think to check. Flag it for an admin
                // instead; they (or the donor, via the portal download route) can
                // regenerate later — it reuses the receiptNumber already assigned above,
                // so retrying doesn't burn a second sequential number.
                reportError(err, { area: "webhook", action: "webhook.don-recu-fiscal", extra: { associationId: don.associationId, donId, stripeEventId: event.id } })
                const admins = await prisma.user.findMany({
                  where:  { associationId: don.associationId, role: { in: ["ADMIN", "PRESIDENT", "TRESORIER"] }, active: true },
                  select: { id: true },
                })
                if (admins.length) {
                  const donorLabel = don.donorType === "COMPANY" ? (don.companyName ?? don.firstName) : `${don.firstName} ${don.lastName}`
                  await prisma.notification.createMany({
                    data: admins.map(a => ({
                      userId: a.id,
                      title:  "Échec de génération d'un reçu fiscal",
                      body:   `Le reçu fiscal pour le don de ${donorLabel} n'a pas pu être généré automatiquement — téléchargez-le et renvoyez-le manuellement.`,
                      link:   "/dashboard/dons",
                      scope:  "GESTION",
                    })),
                    skipDuplicates: true,
                  })
                  await pusherServer.trigger(`private-association-${don.associationId}`, "new-notification", {}).catch(() => {})
                }
              }
            }
          }

          const refreshed = await prisma.don.findUnique({ where: { id: donId }, select: { receiptNumber: true } })

          sendEmail({
            ...donConfirmationEmail({
              firstName:           don.firstName,
              email:               don.email,
              associationName:     assoc.name,
              amount:              Number(don.amount),
              paidAt,
              canIssueTaxReceipts: assoc.canIssueTaxReceipts && issueReceipt,
              receiptNumber:       refreshed?.receiptNumber ?? undefined,
              donorType:           don.donorType,
              deductibleAmount:    don.receiptMode === "PARTIAL" && don.deductibleAmount != null ? Number(don.deductibleAmount) : undefined,
              branding:            await resolveEmailBranding(don.associationId),
            }),
            attachments: pdfAttachment ? [pdfAttachment] : undefined,
          }, { associationId: don.associationId, membreId: don.membreId ?? undefined, source: "TRANSACTION", sourceId: donId })
            .catch(error => reportError(error, { area: "email", action: "webhook.don-confirmation-email", extra: { associationId: don.associationId, donId, stripeEventId: event.id } }))
        }

        await writeActivityLog({
          associationId: don.associationId,
          action:        "DON_PAID",
          entity:        "Don",
          entityId:      donId,
          label:         don.donorType === "COMPANY" ? (don.companyName ?? don.firstName) : `${don.firstName} ${don.lastName}`,
          metadata:      { amount: Number(don.amount) },
        })

        await notifyDonResponsable({
          associationId: don.associationId, donId,
          donorLabel: don.donorType === "COMPANY" ? (don.companyName ?? don.firstName) : `${don.firstName} ${don.lastName}`,
          amount: Number(don.amount), paymentMethod: "STRIPE", paidAt: true,
        }).catch(error => reportError(error, { area: "webhook", action: "webhook.don-notify-responsable", extra: { associationId: don.associationId, donId, stripeEventId: event.id } }))
      }
      break
    }

    case "checkout.session.expired": {
      const sess       = event.data.object as Stripe.Checkout.Session
      const commandeId = sess.metadata?.commandeId
      const orderId    = sess.metadata?.orderId

      if (orderId) {
        const anyTicket = await prisma.participation.findFirst({
          where:  { orderId },
          select: { id: true, evenement: { select: { title: true, associationId: true } } },
        })
        // Release the held slots so someone else can take them — the rows themselves stay
        // (same orderId) so a retry from the portal reuses and renames them instead of
        // minting duplicates.
        await prisma.participation.updateMany({
          where: { orderId, ticketPaidAt: null },
          data:  { rsvp: null },
        })
        if (anyTicket?.evenement) {
          await writeActivityLog({
            associationId: anyTicket.evenement.associationId,
            action:        "TICKET_CHECKOUT_EXPIRED",
            entity:        "Participation",
            entityId:      anyTicket.id,
            label:         anyTicket.evenement.title,
            metadata:      { stripeSessionId: sess.id },
          })
        }
        break
      }

      if (!commandeId) break

      const commande = await prisma.boutiqueCommande.findUnique({
        where:   { id: commandeId },
        include: { items: { select: { varianteId: true, quantity: true } } },
      })
      if (!commande || commande.status !== "PENDING") break

      await prisma.$transaction([
        prisma.boutiqueCommande.update({
          where: { id: commandeId },
          data:  { status: "CANCELLED" },
        }),
        ...commande.items.map(item =>
          prisma.boutiqueVariante.update({
            where: { id: item.varianteId },
            data:  { stock: { increment: item.quantity } },
          })
        ),
      ])
      break
    }

    // Tops up application_fee_amount for non-standard cards (premium EEA, international, UK)
    // whose real Stripe fee exceeds the standard-EEA-card estimate baked in at checkout — see
    // reconcileConnectChargeStripeFee for why this can only be known after the charge.
    case "charge.succeeded": {
      const charge = event.data.object as Stripe.Charge
      await reconcileConnectChargeStripeFee(charge, event.id)
      break
    }

    // Safety net for refunds issued outside the app's own self-service cancellation
    // flows (Stripe Dashboard, disputes/chargebacks) — reverses the Income and the
    // paid state of whichever entity the charge belongs to.
    case "charge.refunded": {
      const charge         = event.data.object as Stripe.Charge
      const paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id
      if (!paymentIntentId) break

      // Only the metadata-keyed branches further down need this object — the Income/cotisation
      // reversal itself keys on charge.payment_intent, which the charge already carries. So a
      // PaymentIntent Stripe genuinely no longer has (wiped test data, an id belonging to
      // another platform account after a key rotation) has no metadata to route on and nothing
      // left to reverse: a clean 200. Anything else (network blip, rate limit, Stripe outage)
      // is transient and must propagate — swallowing it, as `.catch(() => null)` used to, ends
      // the delivery with a 200, so Stripe never retries and a refunded cotisation stays PAYE
      // for good. Same deliberate choice as the invoice lookup at the bottom of this case.
      let paymentIntent: Stripe.PaymentIntent
      try {
        paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId)
      } catch (err) {
        if (err instanceof Stripe.errors.StripeInvalidRequestError && err.code === "resource_missing") break
        throw err
      }

      const { cotisationId, orderId, donId, commandeId, associationId, draftId } = paymentIntent.metadata

      // A single checkout (cotisation, ticket order, don, commande) can bundle several
      // paid seats/items behind one PaymentIntent. When the refund is partial (e.g. the
      // portal's own cancel-ticket flow refunding a single companion seat), the app has
      // already applied the matching Participation/Income change directly — blanket-
      // reversing everything tied to this paymentIntent here would also wipe out seats
      // or income rows that are still legitimately paid. Only treat this as the "external
      // refund" safety net (Stripe Dashboard, disputes) when the whole charge was refunded.
      if (charge.amount_refunded < charge.amount) {
        if (associationId) {
          // Stripe can redeliver the same event; charge.amount_refunded is the *cumulative*
          // total refunded on the charge, so blindly re-running this on a redelivery (or on
          // a second, later partial refund of the same charge that we haven't seen yet vs.
          // one we have) would double-subtract from the ledger. Guard on this specific
          // event's id — recorded in the activity log we're about to write anyway — before
          // doing anything mutating.
          const alreadyProcessed = await prisma.activityLog.findFirst({
            where: {
              associationId,
              action:   "PARTIAL_REFUND_RECEIVED",
              entityId: paymentIntentId,
              metadata: { path: ["stripeEventId"], equals: event.id },
            },
            select: { id: true },
          })
          if (alreadyProcessed) break

          await writeActivityLog({
            associationId,
            action:   "PARTIAL_REFUND_RECEIVED",
            entity:   "Payment",
            entityId: paymentIntentId,
            metadata: { amountRefunded: charge.amount_refunded, amount: charge.amount, stripeEventId: event.id },
          })

          // A partial refund triggered by our own /api/boutique/commandes/[id]/refund route
          // (unlike Don/Cotisation/Ticket, which have no equivalent in-app partial-refund
          // action yet) already adjusted the linked Income rows and BoutiqueCommande.total
          // Amount itself, synchronously, before ever calling Stripe — this webhook delivery
          // is just that same refund's own echo arriving after the fact. Applying the
          // proportional-split math below on top of it would double-subtract. That route
          // tags the Stripe Refund it creates for exactly this check; an externally-issued
          // partial refund (Stripe Dashboard) has no such tag and still needs the fallback
          // below, which is the whole point of this branch.
          let skipLedgerAdjustment = false
          if (commandeId) {
            const recentRefunds = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 1 })
              .catch(error => {
                reportError(error, { area: "stripe", action: "webhook.charge-refunded-list-refunds", extra: { associationId, commandeId, paymentIntentId, stripeEventId: event.id } })
                return null
              })
            skipLedgerAdjustment = recentRefunds?.data[0]?.metadata?.source === "boutique-refund-route"
          }

          // Reflect the actual amount kept in the ledger instead of leaving it at the
          // pre-refund total — an activity-log entry alone doesn't correct the books.
          // When one PaymentIntent backs several Income rows (a multi-seat ticket order),
          // there's no way to tell from the charge alone which seat the refund applies to,
          // so the cut is spread proportionally to each row's own original amount — an
          // even split only holds when every seat in the order was priced identically,
          // which ticket tiers no longer guarantee (a mixed free+paid order would otherwise
          // dock the free seat's already-zero income just as much as the paid one).
          const incomes = skipLedgerAdjustment ? [] : await prisma.income.findMany({ where: { reference: paymentIntentId, status: "PAID" } })
          if (incomes.length) {
            const refundedEuros = charge.amount_refunded / 100
            const totalOriginal = incomes.reduce((sum, i) => sum + Number(i.amount), 0)
            await prisma.$transaction(
              incomes.map(i => {
                const share = totalOriginal > 0
                  ? (Number(i.amount) / totalOriginal) * refundedEuros
                  : refundedEuros / incomes.length
                return prisma.income.update({
                  where: { id: i.id },
                  data:  { amount: Math.max(0, Number(i.amount) - share) },
                })
              })
            )
          }

          // Mirror the same reduction for the Stripe-fee Expense rows this charge booked (see
          // connect-stripe-fee.ts's bookConnectFeeExpense) — same reference, same
          // skipLedgerAdjustment guard. Unlike the Income split above (whose row total already
          // approximates the full charge, so "this row's share of the refunded euros" is the
          // right formula), these fee rows are tiny relative to the charge — the correct
          // reduction is "refund the same FRACTION of the charge that was refunded", applied to
          // each fee row's own original amount, not a share of the refunded euros themselves.
          const feeExpenses = skipLedgerAdjustment ? [] : await prisma.expense.findMany({
            where: { reference: paymentIntentId, status: "VALIDATED", description: { in: [FEE_EXPENSE_DESCRIPTIONS.stripeFee, FEE_EXPENSE_DESCRIPTIONS.commission] } },
          })
          if (feeExpenses.length) {
            const refundFraction = charge.amount > 0 ? charge.amount_refunded / charge.amount : 1
            await prisma.$transaction(
              feeExpenses.map(e => prisma.expense.update({
                where: { id: e.id },
                data:  { amount: Math.max(0, Number(e.amount) * (1 - refundFraction)) },
              }))
            )
          }

          // The Income rows above are Finances' system of record, but a boutique
          // commande's own totalAmount is read directly by other parts of the app (order
          // detail, receipt PDF, the income statement's "Loja" bucket via Income.commandeId)
          // and must not go stale relative to them. Same read-then-subtract shape as the
          // Income update above (not a `decrement`, to floor at 0 the same way) — and the
          // same caveat applies: charge.amount_refunded is Stripe's *cumulative* total on
          // this charge, not this event's delta, so this inherits whatever correctness the
          // Income math above already has across a second/later partial refund of the same
          // charge. Not attempting to fix that here — out of scope for keeping this field in
          // sync with Income, not introducing new behavior beyond matching it.
          if (commandeId && !skipLedgerAdjustment) {
            const commande = await prisma.boutiqueCommande.findUnique({ where: { id: commandeId }, select: { totalAmount: true } })
            if (commande) {
              await prisma.boutiqueCommande.update({
                where: { id: commandeId },
                data:  { totalAmount: Math.max(0, commande.totalAmount - charge.amount_refunded) },
              })
            }
          }

          // A partial Dashboard refund is easy to miss — it doesn't touch any status the
          // admin normally looks at (Cotisation stays PAYE, Don stays un-refunded). Surface
          // it as a real notification instead of leaving it buried in the activity log.
          const admins = await prisma.user.findMany({
            where:  { associationId, role: { in: ["ADMIN", "PRESIDENT", "TRESORIER"] }, active: true },
            select: { id: true },
          })
          if (admins.length) {
            const amountLabel = (charge.amount_refunded / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
            let body = `Un remboursement partiel de ${amountLabel} a été reçu depuis Stripe. Le grand livre a été ajusté en conséquence.`
            if (donId) {
              const don = await prisma.don.findUnique({ where: { id: donId }, select: { receiptNumber: true } })
              if (don?.receiptNumber) {
                body += ` Ce don a déjà un reçu fiscal émis (n°${don.receiptNumber}) — vérifiez s'il doit être corrigé ou annulé manuellement.`
              }
            }
            await prisma.notification.createMany({
              data: admins.map(a => ({
                userId: a.id,
                title:  "Remboursement partiel reçu",
                body,
                link:   "/dashboard/tresorerie",
                scope:  "GESTION",
              })),
              skipDuplicates: true,
            })
            await pusherServer.trigger(`private-association-${associationId}`, "new-notification", {}).catch(() => {})
          }
        }
        break
      }

      await prisma.income.updateMany({
        where: { reference: paymentIntentId, status: "PAID" },
        data:  { status: "CANCELLED" },
      })

      // Same cancellation for the Stripe-fee Expense rows this charge booked — scoped to our
      // two auto-created lines (by description), never a user's own manual expense that
      // happens to carry the same reference. See connect-stripe-fee.ts's bookConnectFeeExpense.
      await prisma.expense.updateMany({
        where: { reference: paymentIntentId, status: "VALIDATED", description: { in: [FEE_EXPENSE_DESCRIPTIONS.stripeFee, FEE_EXPENSE_DESCRIPTIONS.commission] } },
        data:  { status: "CANCELLED" },
      })

      // Every cotisation payment this charge paid for — a one-off cotisation (cotisationId), each
      // registrant of a group checkout (draftId), or a public one-off adhésion whose cotisationId
      // metadata backfill failed — removed through the shared helper so the CotisationPayment
      // rows, amountPaid and status stay in agreement (setting amountPaid to 0 directly, as this
      // branch used to, left the payment rows behind, and removing one of them later pushed
      // amountPaid negative). Their Income rows were soft-cancelled just above and stay that way.
      // Idempotent: a redelivery finds the payments already gone and reverses nothing — which is
      // also why the COTISATION_REFUNDED activity logs are written inside that helper's own
      // transaction rather than here, from what it returns (see the helper for the reasoning).
      const refundedCotisations = await removeRefundedCotisationPaymentsByReference(paymentIntentId, {
        paymentIntentId, stripeEventId: event.id,
      }, associationId)

      if (donId) {
        const { count } = await prisma.don.updateMany({
          where: { id: donId, refundedAt: null },
          data:  { refundedAt: new Date() },
        })
        if (count > 0 && associationId) {
          await writeActivityLog({ associationId, action: "DON_REFUNDED", entity: "Don", entityId: donId })
        }
      } else if (cotisationId) {
        // Normally already reversed just above. What's left here is a cotisation paid before
        // every Stripe path went through recordCotisationPayment (the public adhésion checkout
        // until 2026-09-19, any cotisation paid before partial payments existed): PAYE with
        // amountPaid set directly and no CotisationPayment row for the reference lookup to find.
        // Only when it has no payment row at all does the old direct reset still apply — with
        // nothing recorded, amountPaid 0 can't contradict a payment row. A cotisation that does
        // have payments, none of them from this charge, is deliberately left alone: that's the
        // CotisationOverpaymentError path, where this charge was booked as a standalone Income
        // and the cotisation was settled by a manual payment that still stands.
        // Status isn't simply reset to EN_ATTENTE: if the due date has since passed, the
        // refunded cotisation should land on EN_RETARD, not silently look on-time again.
        const cotisationForRefund = refundedCotisations.some(refundedCotisation => refundedCotisation.id === cotisationId)
          ? null
          : await prisma.cotisation.findFirst({
              where:  { id: cotisationId, status: "PAYE", payments: { none: {} } },
              select: { amount: true, dueDate: true, installments: { select: { amount: true, dueDate: true, order: true } } },
            })
        if (cotisationForRefund) {
          const refundedStatus = deriveCotisationStatus({
            currentStatus: "EN_ATTENTE",
            amount:        Number(cotisationForRefund.amount),
            amountPaid:    0,
            dueDate:       cotisationForRefund.dueDate,
            installments:  cotisationForRefund.installments.map(i => ({ amount: Number(i.amount), dueDate: i.dueDate, order: i.order })),
          })
          // Same conditions as the read above, re-checked atomically — a concurrent delivery
          // of this event (or a payment recorded in between) makes this match nothing.
          const { count: legacyResetCount } = await prisma.cotisation.updateMany({
            where: { id: cotisationId, status: "PAYE", payments: { none: {} } },
            data:  { status: refundedStatus, paidAt: null, amountPaid: 0 },
          })
          if (legacyResetCount > 0 && associationId) {
            await writeActivityLog({ associationId, action: "COTISATION_REFUNDED", entity: "Cotisation", entityId: cotisationId })
          }
        }
      } else if (orderId) {
        const refundedTicket = await prisma.participation.findFirst({ where: { orderId }, select: { id: true } })
        const { count } = await prisma.participation.updateMany({
          where: { orderId, ticketPaidAt: { not: null } },
          data:  { ticketPaidAt: null, stripeSessionId: null, amount: null, rsvp: null },
        })
        if (count > 0 && associationId && refundedTicket) {
          await writeActivityLog({ associationId, action: "TICKET_REFUNDED", entity: "Participation", entityId: refundedTicket.id })
        }
      } else if (commandeId) {
        const commande = await prisma.boutiqueCommande.findUnique({
          where:   { id: commandeId },
          include: { items: { select: { varianteId: true, quantity: true } } },
        })
        if (commande && commande.status === "PAID") {
          await prisma.$transaction([
            prisma.boutiqueCommande.update({ where: { id: commandeId }, data: { status: "CANCELLED" } }),
            ...commande.items.map(item =>
              prisma.boutiqueVariante.update({
                where: { id: item.varianteId },
                data:  { stock: { increment: item.quantity } },
              })
            ),
          ])
          if (associationId) {
            await writeActivityLog({ associationId, action: "COMMANDE_REFUNDED", entity: "BoutiqueCommande", entityId: commandeId })
          }
        }
      } else if (draftId && associationId) {
        // A fully-refunded multi-registrant MembershipForm payment (see checkout/route.ts's
        // "Ajouter un autre adhérent" and src/lib/webhook/membership-multi.ts). Each paying
        // registrant's cotisation was already reversed above — consumeMembershipCheckoutDraft
        // records one CotisationPayment per registrant with this PaymentIntent as its Income
        // reference, which is what identifies them (the draft itself keeps no link to the rows it
        // created). The accounts themselves are left alone (deactivating people is a judgment
        // call), and free-tier registrants stay EXONERE since this charge never paid for them —
        // so a human still gets told. Groups consumed before that recording existed (2026-09-19)
        // have no such payment rows: nothing was reversed, and the message says so instead —
        // worded so it also stays true in the one other way to reach it with nothing reversed (a
        // retry after the reversal committed but this log didn't get written).
        // Guarded on its own activity log so a redelivered event doesn't page the admins again —
        // a charge can only be fully refunded once, so one log per draft means already handled.
        const alreadyNotified = await prisma.activityLog.findFirst({
          where:  { associationId, action: "MEMBERSHIP_GROUP_REFUNDED", entityId: draftId },
          select: { id: true },
        })
        if (alreadyNotified) break

        // Notify first, write the marker last. The other way round, a failing notification
        // insert 500s the handler, Stripe redelivers, the guard above matches the marker that
        // did get written — and nobody is ever told a group adhésion was refunded. This order
        // makes the worst case a duplicate notification instead of a lost one, which is the
        // right trade-off here: the check above can't be atomic with the write below anyway, so
        // two concurrent deliveries can already both get through. writeActivityLog swallows its
        // own errors too, so the marker can't be relied on to fail loudly if it doesn't land.
        const admins = await prisma.user.findMany({
          where:  { associationId, role: { in: ["ADMIN", "PRESIDENT", "TRESORIER"] }, active: true },
          select: { id: true },
        })
        if (admins.length) {
          const amountLabel = (charge.amount_refunded / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
          const cotisationsOutcome = refundedCotisations.length > 0
            ? `Les ${refundedCotisations.length} cotisation(s) payée(s) par ce paiement ne sont plus marquées comme réglées. Les comptes créés restent actifs — désactivez-les manuellement si besoin.`
            : "Aucune cotisation payée par ce paiement n'a pu être annulée automatiquement — vérifiez l'état des cotisations de ce groupe et des comptes créés, et corrigez-les manuellement si besoin."
          await prisma.notification.createMany({
            data: admins.map(a => ({
              userId: a.id,
              title:  "Adhésion groupée remboursée",
              body:   `Un remboursement total de ${amountLabel} a été reçu pour une inscription groupée. ${cotisationsOutcome}`,
              link:   "/dashboard/membres",
              scope:  "GESTION",
            })),
            skipDuplicates: true,
          })
          await pusherServer.trigger(`private-association-${associationId}`, "new-notification", {}).catch(() => {})
        }

        await writeActivityLog({
          associationId,
          action:   "MEMBERSHIP_GROUP_REFUNDED",
          entity:   "MembershipCheckoutDraft",
          entityId: draftId,
          metadata: { refundedCotisationIds: refundedCotisations.map(refundedCotisation => refundedCotisation.id), stripeEventId: event.id },
        })
      } else {
        // A recurring cotisation's renewal or an installment plan's monthly charge: Stripe mints
        // that PaymentIntent itself when the invoice is finalized, so it carries none of the
        // metadata the branches above key on, and the Income its invoice.paid handler posted
        // references the invoice id, not the PaymentIntent (see handleCotisationInvoicePaid and
        // handleInstallmentInvoicePaid) — the lookup above found nothing. This API version no
        // longer exposes charge.invoice, so the invoice is reached through its InvoicePayment.
        // Reversing that payment re-derives the status: a refunded renewal is no longer PAYE, a
        // refunded installment drops the cotisation back to PARTIELLEMENT_PAYEE/EN_RETARD. Its
        // Income is soft-cancelled like every other refunded Income here. Any other invoice
        // (platform billing, a recurring donation) simply has no cotisation payment to find.
        // A Stripe API error propagates on purpose: the webhook answers 500 and Stripe retries,
        // rather than a refunded membership staying PAYE for good.
        const invoicePayments = await stripe.invoicePayments.list({
          payment: { type: "payment_intent", payment_intent: paymentIntentId },
          limit:   1,
        })
        const refundedInvoice   = invoicePayments.data[0]?.invoice
        const refundedInvoiceId = typeof refundedInvoice === "string" ? refundedInvoice : refundedInvoice?.id
        if (refundedInvoiceId) {
          // COTISATION_REFUNDED logs are written inside the helper's transaction, alongside the
          // reversal they describe — same reasoning as the call earlier in this branch.
          await removeRefundedCotisationPaymentsByReference(refundedInvoiceId, {
            paymentIntentId, invoiceId: refundedInvoiceId, stripeEventId: event.id,
          }, associationId)

          // The Stripe-fee Expense rows for a subscription/installment charge are booked with
          // this same invoice id as their reference (see connect-stripe-fee.ts's
          // resolveFeeExpenseReference) — the unconditional paymentIntentId-keyed cancel above
          // never finds them, only this invoice-keyed lookup does.
          await prisma.expense.updateMany({
            where: { reference: refundedInvoiceId, status: "VALIDATED", description: { in: [FEE_EXPENSE_DESCRIPTIONS.stripeFee, FEE_EXPENSE_DESCRIPTIONS.commission] } },
            data:  { status: "CANCELLED" },
          })
        }
      }
      break
    }

    // ── SaaS subscription lifecycle ───────────────────────────────────────
    case "customer.subscription.created":
    case "customer.subscription.updated": {
      const sub = event.data.object as Stripe.Subscription

      // MUST run before anything else in this handler — a donor's recurring-donation
      // Subscription lands on this exact event type too (same platform Stripe account,
      // Connect destination charges). Falling through into the Association logic below
      // for one would silently overwrite an association's plan/subscriptionStatus based
      // on a stranger's 5€/month donation. See the module for the full explanation.
      if (isDonationSubscriptionEvent(sub)) {
        await handleDonationSubscriptionSynced(sub)
        break
      }
      if (isCotisationSubscriptionEvent(sub)) {
        await handleCotisationSubscriptionSynced(sub)
        break
      }
      // Nothing to sync — an installment plan's own status (ACTIVE/COMPLETED/CANCELLED) is
      // driven entirely by invoice.paid/customer.subscription.deleted, not by Stripe's
      // subscription status field. Still needs to short-circuit here, same reasoning as the
      // two branches above: falling through would otherwise try to match this Subscription's
      // id against Association.stripeSubscriptionId.
      if (isMembershipInstallmentEvent(sub)) break

      const newStatus = toSubscriptionStatus(sub.status)

      // Fetched (rather than a blind updateMany) so we can tell whether this transition
      // is entering or leaving SUSPENDED — needed to stamp/clear suspendedAt, which
      // drives the "suspended since" messaging on the standby screen and backoffice.
      const assoc = await prisma.association.findFirst({
        where:  { stripeSubscriptionId: sub.id },
        select: { id: true, name: true, subscriptionStatus: true, plan: true, cancelAtPeriodEnd: true },
      })
      if (!assoc) break

      // An admin switching Starter/Essentiel/Pro from the Stripe Customer Portal lands here as a
      // price change on the existing subscription item — this is what syncs Association.plan
      // back so the member limit and IA gating (src/lib/plan-limits.ts, src/lib/modules.ts)
      // reflect the new tier. Prices outside PLAN_PRICES (the legacy single-product price)
      // resolve to null and leave `plan` untouched.
      const priceId    = sub.items.data[0]?.price.id
      const newTier    = priceId ? tierForPriceId(priceId) : null
      const newPlan    = newTier ? planFromTier(newTier) : null
      // Read regardless of whether the price matches a known PLAN_PRICES tier — a
      // PricingOffer's custom Stripe price (see src/lib/pricing-offers.ts) never resolves
      // via tierForPriceId, but platformFeeRate() (src/lib/stripe.ts) still needs its
      // amount to tell a 0€-forever offer phase apart from a genuinely paying subscription.
      const newAmountCents = sub.items.data[0]?.price.unit_amount ?? null

      // A card-free trial Stripe just cancelled for lack of a payment method (see
      // src/lib/webhook/platform-trial.ts). Normally arrives as customer.subscription.
      // deleted below; handled here too since Stripe doesn't promise which of the two
      // events lands first.
      const trialExpired = isTrialExpiry(sub, assoc)

      await prisma.association.update({
        where: { id: assoc.id },
        data:  {
          subscriptionStatus: newStatus,
          subscriptionAmountCents: newAmountCents,
          ...(newPlan ? { plan: newPlan } : {}),
          suspendedAt:
            newStatus === "SUSPENDED"
              ? (assoc.subscriptionStatus === "SUSPENDED" ? undefined : new Date())
              : null,
          // Cleared as soon as the association is back on a live subscription (card added
          // and re-subscribed), kept as-is while it stays CANCELLED for another reason.
          trialExpiredAt:      newStatus === "CANCELLED" ? (trialExpired ? new Date() : undefined) : null,
          // FORM-132 — the general-purpose counterpart to trialExpiredAt above, for every
          // other way a subscription ends up CANCELLED (Stripe Customer Portal, admin action).
          // Same clear-on-leaving-CANCELLED behavior.
          subscriptionCancelledAt:
            newStatus === "CANCELLED" ? (trialExpired ? undefined : new Date()) : null,
          cancelAtPeriodEnd:   sub.cancel_at_period_end,
          currentPeriodEndsAt: subscriptionPeriodEnd(sub),
        },
      })

      // L'essai est fini (payé, résilié ou suspendu) : on referme l'essai "tout inclus".
      // Sans effet pour une association qui n'en a pas eu (src/lib/full-access-trial.ts).
      if (newStatus !== "TRIAL") await endFullAccessTrial(assoc.id)

      if (trialExpired) {
        await handleTrialExpired({ associationId: assoc.id, associationName: assoc.name, stripeSubscriptionId: sub.id, stripeEventId: event.id })
      }

      // Unlike /api/billing/reactivate, a Customer Portal downgrade can't be blocked ahead
      // of time — Stripe has already committed the price change by the time this event
      // arrives. Only option left is to catch it right after the fact: if it actually moved
      // the association to a smaller tier (not just a routine renewal — newPlan differs from
      // what it was) and that leaves them over the new cap, tell the admins immediately
      // instead of letting them find out later from a failed member-creation attempt.
      if (newPlan && newPlan !== assoc.plan) {
        const [pricing, activeCount] = await Promise.all([
          getPricingInfo(),
          prisma.membre.count({ where: { associationId: assoc.id, status: "ACTIF", deletedAt: null } }),
        ])
        const newLimit = memberLimitForPlan(newPlan, pricing)
        if (activeCount > newLimit) {
          // Stripe can redeliver this same event; skipDuplicates on the notification insert
          // below wouldn't actually catch that (Notification has no unique constraint to
          // collide on) — guard explicitly on this event's id instead, same pattern as
          // invoice.payment_failed above.
          const alreadyNotified = await prisma.activityLog.findFirst({
            where: {
              associationId: assoc.id,
              action:        "SUBSCRIPTION_DOWNGRADE_OVER_LIMIT",
              entityId:      assoc.id,
              metadata:      { path: ["stripeEventId"], equals: event.id },
            },
            select: { id: true },
          })

          if (!alreadyNotified) {
            const admins = await prisma.user.findMany({
              where:  { associationId: assoc.id, role: { in: ["ADMIN", "PRESIDENT"] }, active: true },
              select: { id: true },
            })
            if (admins.length) {
              const tierLabel = planLabel(newPlan)
              await prisma.notification.createMany({
                data: admins.map(a => ({
                  userId: a.id,
                  title:  "Formule en dessous du nombre de membres",
                  body:   `Votre formule ${tierLabel} limite à ${newLimit} membres actifs, mais votre association en compte ${activeCount}. Vous ne pourrez pas ajouter de nouveaux membres tant que vous n'aurez pas repris une formule supérieure.`,
                  link:   "/dashboard/parametres?tab=abonnement",
                  scope:  "GESTION",
                })),
              })
              await pusherServer.trigger(`private-association-${assoc.id}`, "new-notification", {}).catch(() => {})
            }

            await writeActivityLog({
              associationId: assoc.id,
              action:        "SUBSCRIPTION_DOWNGRADE_OVER_LIMIT",
              entity:        "Association",
              entityId:      assoc.id,
              metadata:      { newPlan, activeCount, newLimit, stripeEventId: event.id },
            })
          }
        }
      }
      break
    }
    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription

      // Same discrimination as customer.subscription.created/updated above — a donor
      // stopping their recurring gift must never be able to cancel an association's
      // Formwise subscription.
      if (isDonationSubscriptionEvent(sub)) {
        await handleDonationSubscriptionDeleted(sub)
        break
      }
      if (isCotisationSubscriptionEvent(sub)) {
        await handleCotisationSubscriptionDeleted(sub)
        break
      }
      if (isMembershipInstallmentEvent(sub)) {
        await handleMembershipInstallmentDeleted(sub)
        break
      }

      // Fetched (rather than a blind updateMany) to tell a card-free trial Stripe ended for
      // lack of a payment method apart from an admin's own cancellation — see
      // isTrialExpiry() and the same branch in customer.subscription.updated above.
      const assoc = await prisma.association.findFirst({
        where:  { stripeSubscriptionId: sub.id },
        select: { id: true, name: true, subscriptionStatus: true, cancelAtPeriodEnd: true },
      })
      if (!assoc) break

      const trialExpired = isTrialExpiry(sub, assoc)
      await prisma.association.update({
        where: { id: assoc.id },
        data:  {
          subscriptionStatus:  "CANCELLED",
          suspendedAt:         null,
          cancelAtPeriodEnd:   false,
          currentPeriodEndsAt: null,
          ...(trialExpired ? { trialExpiredAt: new Date() } : { subscriptionCancelledAt: new Date() }),
        },
      })
      await endFullAccessTrial(assoc.id)
      if (trialExpired) {
        await handleTrialExpired({ associationId: assoc.id, associationName: assoc.name, stripeSubscriptionId: sub.id, stripeEventId: event.id })
      }
      break
    }

    // 3 days before a trial ends. Only an association's own card-free trial (see
    // /api/register) has anything to do here; a donor's or member's recurring
    // subscription never carries a trial but is filtered out all the same, for the same
    // reason as in customer.subscription.created/updated above.
    case "customer.subscription.trial_will_end": {
      const sub = event.data.object as Stripe.Subscription
      if (isDonationSubscriptionEvent(sub) || isCotisationSubscriptionEvent(sub) || isMembershipInstallmentEvent(sub)) break
      await handleTrialWillEnd(sub, event.id)
      break
    }

    // Fires ~1h before Stripe auto-finalizes a subscription's invoice — the one chance to set
    // a fixed application_fee_amount on it, since application_fee_percent (set at subscription
    // creation) can't express Stripe's own fixed €0.25 component. No-ops for the platform's own
    // Association billing subscriptions (not a Connect destination charge) and for any invoice
    // that isn't tied to one of our 3 recurring-membership models — see the module.
    case "invoice.created": {
      const invoice = event.data.object as Stripe.Invoice
      await applyConnectSubscriptionInvoiceFee(invoice)
      break
    }

    // Every successful recurring-donation charge (including the very first one — see the
    // module) — nothing here concerns platform billing, so unlike the shared subscription
    // events above there's no existing logic to guard: this case simply doesn't exist for
    // anything else on this endpoint.
    case "invoice.paid": {
      const invoice = event.data.object as Stripe.Invoice
      await handleDonationInvoicePaid(invoice)
      const cotisationResult  = await handleCotisationInvoicePaid(invoice)
      const installmentResult = await handleInstallmentInvoicePaid(invoice)
      // One of our own membership subscriptions whose checkout.session.completed hasn't created
      // its row yet (see shouldRetryUntilCheckoutProcessed) — anything non-2xx makes Stripe
      // redeliver this same event later with backoff, by which point the row exists. An explicit
      // response rather than a throw: this is an expected ordering race, not a failure worth an
      // unhandled-error stack trace. Safe to replay: the donation handler dedupes on the invoice
      // id (Don.stripeSessionId), and both membership handlers on the Income it posts (see
      // isReferenceAlreadyRecorded), so a redelivery can't record the same payment twice.
      if (cotisationResult === "awaiting-checkout" || installmentResult === "awaiting-checkout") {
        return NextResponse.json({ error: "Adhésion pas encore enregistrée — paiement à retraiter plus tard" }, { status: 503 })
      }

      // A PricingOffer converted to standard pricing (see /api/backoffice/pricing-offers/[id]/convert)
      // with "release after first confirmed payment" requested — once the new catalog-price
      // phase actually generates a paid invoice, release the schedule so the association ends
      // up structurally identical to one onboarded through the normal register flow. Runs
      // independently of the donation/cotisation/installment handling above: a platform-billing
      // invoice never carries their discriminating metadata, so there's no overlap.
      const platformSubId = invoiceSubscriptionId(invoice)
      if (platformSubId && invoice.amount_paid > 0) {
        // Tell the Formwise team whenever an association's OWN subscription invoice gets
        // paid against the real Essentiel catalog price — distinguishes a genuine
        // conversion from the historical 0€ PricingOffer phase (a different, custom
        // price_data price that never matches either catalog id here).
        const lineItem      = invoice.lines.data[0]
        const linePriceId   = lineItem?.pricing?.price_details?.price
        const linePriceIdStr = typeof linePriceId === "string" ? linePriceId : linePriceId?.id ?? null
        const paidCycle = linePriceIdStr === priceIdFor("essential", "monthly") ? "Mensuel"
          : linePriceIdStr === priceIdFor("essential", "yearly") ? "Annuel"
          : null
        if (paidCycle && FORMWISE_BILLING_NOTIFICATION_EMAIL) {
          const notifyAssoc = await prisma.association.findFirst({
            where:  { stripeSubscriptionId: platformSubId },
            select: { id: true, name: true },
          })
          if (notifyAssoc) {
            // Scoped to the association, not this invoice/event: the point is a one-time
            // "she converted off the free offer" notice, not a running log of every
            // monthly/annual renewal — so any PRIOR notification for this association
            // (any invoice) blocks sending again, not just a redelivery of this same one.
            const alreadyNotified = await prisma.activityLog.findFirst({
              where: {
                associationId: notifyAssoc.id,
                action:        "SUBSCRIPTION_PAYMENT_CONFIRMED_NOTIFIED",
              },
              select: { id: true },
            })
            if (!alreadyNotified) {
              await writeActivityLog({
                associationId: notifyAssoc.id,
                action:        "SUBSCRIPTION_PAYMENT_CONFIRMED_NOTIFIED",
                entity:        "Invoice",
                entityId:      invoice.id ?? null,
                metadata:      { stripeEventId: event.id },
              })
              const paidAt = invoice.status_transitions?.paid_at
                ? new Date(invoice.status_transitions.paid_at * 1000)
                : new Date()
              sendEmail(formwiseSubscriptionPaymentConfirmedEmail({
                to:               FORMWISE_BILLING_NOTIFICATION_EMAIL,
                associationName:  notifyAssoc.name,
                cycleLabel:       paidCycle,
                amount:           invoice.amount_paid / 100,
                paidAt,
                invoiceReference: invoice.id ?? "",
              })).catch(error => reportError(error, { area: "email", action: "webhook.subscription-payment-confirmed-email", extra: { associationId: notifyAssoc.id, stripeEventId: event.id } }))
            }
          }
        }

        const pendingAssoc = await prisma.association.findFirst({
          where:  { stripeSubscriptionId: platformSubId, stripeSchedulePendingReleaseAt: { not: null } },
          select: { id: true, stripeSubscriptionScheduleId: true },
        })
        if (pendingAssoc?.stripeSubscriptionScheduleId) {
          const schedule = await stripe.subscriptionSchedules.retrieve(pendingAssoc.stripeSubscriptionScheduleId)
          if (schedule.status === "active") await stripe.subscriptionSchedules.release(schedule.id)
          // stripeSchedulePendingReleaseAt being cleared here IS the idempotency guard — a
          // redelivery of this same event finds nothing left pending and no-ops.
          await prisma.association.update({
            where: { id: pendingAssoc.id },
            data:  { stripeSubscriptionScheduleId: null, stripeSchedulePendingReleaseAt: null },
          })
          await writeActivityLog({
            associationId: pendingAssoc.id,
            action:        "SUBSCRIPTION_SCHEDULE_RELEASED",
            entity:        "Association",
            entityId:      pendingAssoc.id,
            metadata:      { stripeInvoiceId: invoice.id, stripeEventId: event.id },
          })
        }
      }
      break
    }

    // A failed subscription charge otherwise only surfaces once the account is already
    // SUSPENDED (via customer.subscription.updated, after Stripe's dunning retries run
    // out) — nothing tells the admin about the very first failed attempt, so they only
    // find out once they're already locked out. This fires proactively, once per invoice
    // attempt, so they can fix the card before that happens.
    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice

      // Discriminated by invoice.subscription → DonationSubscription lookup rather than
      // metadata: Stripe doesn't copy a Subscription's metadata onto the invoices it
      // generates, so metadata.kind isn't reliably present here the way it is on the
      // Subscription object itself in the two handlers above.
      if (await tryHandleDonationInvoicePaymentFailed(invoice, event.id)) break
      if (await tryHandleCotisationInvoicePaymentFailed(invoice, event.id)) break
      if (await tryHandleInstallmentInvoicePaymentFailed(invoice, event.id)) break

      const customerId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id
      if (!customerId) break

      const assoc = await prisma.association.findFirst({
        where:  { stripeCustomerId: customerId },
        select: { id: true, name: true },
      })
      if (!assoc) break

      // Stripe can redeliver this event for the same failed attempt — guard on it so an
      // admin doesn't get the same "your payment failed" email twice.
      const alreadyProcessed = await prisma.activityLog.findFirst({
        where: {
          associationId: assoc.id,
          action:        "SUBSCRIPTION_PAYMENT_FAILED",
          entityId:      invoice.id,
          metadata:      { path: ["stripeEventId"], equals: event.id },
        },
        select: { id: true },
      })
      if (alreadyProcessed) break

      const admins = await prisma.user.findMany({
        where:  { associationId: assoc.id, role: "ADMIN", active: true },
        select: { id: true, email: true },
      })
      if (!admins.length) break

      await writeActivityLog({
        associationId: assoc.id,
        action:        "SUBSCRIPTION_PAYMENT_FAILED",
        entity:        "Invoice",
        entityId:      invoice.id ?? null,
        metadata:      { amountDue: invoice.amount_due, attemptCount: invoice.attempt_count, stripeEventId: event.id },
      })

      const billingUrl    = `${APP_URL}/dashboard/parametres`
      const attemptCount  = invoice.attempt_count ?? 1
      const nextAttemptAt = invoice.next_payment_attempt ? new Date(invoice.next_payment_attempt * 1000) : null
      const amount        = invoice.amount_due != null ? invoice.amount_due / 100 : null

      for (const admin of admins) {
        if (!admin.email) continue
        sendEmail(subscriptionPaymentFailedEmail({
          email:           admin.email,
          associationName: assoc.name,
          amount,
          attemptCount,
          nextAttemptAt,
          billingUrl,
        }))
          .catch(error => reportError(error, { area: "email", action: "webhook.subscription-payment-failed-email", extra: { associationId: assoc.id, stripeEventId: event.id } }))
      }

      await prisma.notification.createMany({
        data: admins.map(a => ({
          userId: a.id,
          title:  "Échec de paiement",
          body:   "Le prélèvement de votre abonnement a échoué. Mettez à jour votre moyen de paiement.",
          link:   "/dashboard/parametres",
          scope:  "GESTION",
        })),
        skipDuplicates: true,
      })
      await pusherServer.trigger(`private-association-${assoc.id}`, "new-notification", {}).catch(() => {})

      break
    }
  }

  return NextResponse.json({ received: true })
}
