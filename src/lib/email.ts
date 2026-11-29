import { APP_NAME } from "@/config/brand"
import { APP_TIME_ZONE } from "@/lib/date-format"
import { isColorDark } from "@/lib/color"
import { EMAIL_FOOTER_SOCIAL_PLATFORMS, EMAIL_FOOTER_SOCIAL_LABEL, type EmailFooterSettings, type EmailFooterSocialPlatform } from "@/lib/email-footer"
import { toProxiedAssetUrl } from "@/lib/r2"

// Free-text user input (e.g. a custom message on a Devis/Facture send) interpolated into
// an HTML email must be escaped — otherwise it's rendered as markup by the recipient's
// mail client instead of shown as plain text.
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

// ─── Base layout ─────────────────────────────────────────────────────────────

// Resolved via resolveDocumentBranding() (src/lib/plan-limits.ts) at each call site —
// already null when the association's plan doesn't include custom branding, so this
// file doesn't need to know about plans.
export type EmailBranding = {
  logoUrl:       string | null
  accentColor:   string | null
  senderName:    string | null
  signatureHtml: string | null
  footer:        EmailFooterSettings | null
} | null | undefined

// Text links, not icon images — see EMAIL_FOOTER_SOCIAL_PLATFORMS' own comment in
// src/lib/email-footer.ts for why. Only platforms the admin actually filled in show up, in
// the fixed EMAIL_FOOTER_SOCIAL_PLATFORMS order so the row doesn't reshuffle as links are
// added/removed over time.
function renderFooterSocialLinks(socialLinks: EmailFooterSettings["socialLinks"], linkColor: string): string {
  const entries = EMAIL_FOOTER_SOCIAL_PLATFORMS
    .map(platform => ({ platform, url: socialLinks[platform] }))
    .filter((e): e is { platform: EmailFooterSocialPlatform; url: string } => !!e.url?.trim())
  if (!entries.length) return ""
  const links = entries
    .map(({ platform, url }) => `<a href="${escapeHtml(url)}" style="color:${linkColor};text-decoration:none;font-weight:600;">${EMAIL_FOOTER_SOCIAL_LABEL[platform]}</a>`)
    .join(`<span style="color:${linkColor};opacity:0.5;"> · </span>`)
  return `<p style="margin:0 0 8px;font-size:12px;">${links}</p>`
}

// Three preset visual treatments (same "classic/bold/minimal" concept as
// MEMBER_CARD_TEMPLATES) — `footer` null means an association without custom branding
// access, or one that never opened branding settings: the original fixed, unstyled footer.
function renderFooter(associationName: string, footer: EmailFooterSettings | null, fallbackAccent: string): string {
  const nameEsc = escapeHtml(associationName)
  const defaultText = `Email automatique envoyé par ${nameEsc} via ${APP_NAME}.<br>\n              Veuillez ne pas répondre directement à cet email.`
  const textInner = footer?.text ? escapeHtml(footer.text) : defaultText

  if (!footer || footer.style === "classic") {
    return `<tr>
        <td style="padding:20px 40px;border-top:1px solid #e4e4e7;background:#fafafa;">
          ${renderFooterSocialLinks(footer?.socialLinks ?? { facebook: null, instagram: null, linkedin: null, x: null }, "#52525b")}
          <p style="margin:0;font-size:12px;color:#71717a;text-align:center;white-space:pre-wrap;">${textInner}</p>
        </td>
      </tr>`
  }

  if (footer.style === "bold") {
    const bg = footer.color || fallbackAccent
    const fg = isColorDark(bg) ? "#ffffff" : "#111827"
    return `<tr>
        <td bgcolor="${bg}" style="padding:20px 40px;background:${bg};">
          ${renderFooterSocialLinks(footer.socialLinks, fg)}
          <p style="margin:0;font-size:12px;color:${fg};text-align:center;white-space:pre-wrap;">${textInner}</p>
        </td>
      </tr>`
  }

  // minimal — no border, no background, tighter padding.
  return `<tr>
      <td style="padding:12px 40px 20px;">
        ${renderFooterSocialLinks(footer.socialLinks, "#a1a1aa")}
        <p style="margin:0;font-size:11px;color:#a1a1aa;text-align:center;white-space:pre-wrap;">${textInner}</p>
      </td>
    </tr>`
}

// The accent shows through the header's top bar and the button, not as a full-bleed
// banner behind white text — restrained, and it keeps a transparent-background logo
// visible against a plain white header. Kept just short of pure black: Apple Mail/
// Outlook's automatic dark-mode repainting specifically targets #000/#fff pairs for
// inversion (which flips this into unreadable dark-on-dark), and is less aggressive
// with an near-black value that already reads as "intentionally dark".
const ACCENT = "#18181b"

function layout(associationName: string, content: string, branding?: EmailBranding): string {
  // The header strip is the one piece of chrome branding actually colors — it carries no
  // text, so unlike the button below it needs no contrast check. `btn()`'s CTA color stays
  // pinned to the fixed ACCENT regardless of branding (see its own comment) — chromeAccent
  // must stay separate from ACCENT so the dark-mode override below doesn't repaint that
  // button to a color it was never rendered with in light mode.
  const chromeAccent = branding?.accentColor || ACCENT
  const nameEsc = escapeHtml(associationName)
  const headerInner = branding?.logoUrl
    ? `<table cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:middle;"><img src="${toProxiedAssetUrl(branding.logoUrl)}" alt="${nameEsc}" height="32" style="display:block;max-height:32px;max-width:180px;width:auto;"></td>
        <td style="vertical-align:middle;padding-left:12px;"><span style="color:#3f3f46;font-size:14px;font-weight:600;">${nameEsc}</span></td>
      </tr></table>`
    : `<span style="color:#18181b;font-size:17px;font-weight:700;letter-spacing:-0.3px;">${nameEsc}</span>`
  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <style>
    :root { color-scheme: light; supported-color-schemes: light; }
    /* Belt-and-suspenders for clients (Gmail app, some Outlook builds) that ignore the
       meta tags above and repaint dark-mode colors from CSS instead — pins the card and
       button back to their authored light-mode colors. */
    @media (prefers-color-scheme: dark) {
      .email-card { background: ${chromeAccent} !important; }
      .email-btn { background: ${ACCENT} !important; }
      .email-card-bg { background: #fff !important; }
      .email-btn a { color: #fff !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:Arial,sans-serif;color:#111;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:40px 0;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" bgcolor="#ffffff" class="email-card-bg" style="background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7;">
        <tr>
          <td class="email-card" bgcolor="${chromeAccent}" style="background:${chromeAccent};padding:4px;font-size:0;line-height:0;">&nbsp;</td>
        </tr>
        <tr>
          <td class="email-card-bg" bgcolor="#ffffff" style="background:#fff;padding:24px 40px;border-bottom:1px solid #e4e4e7;">
            ${headerInner}
          </td>
        </tr>
        <tr>
          <td class="email-card-bg" bgcolor="#ffffff" style="background:#fff;padding:36px 40px;color:#111;">
            ${content}
          </td>
        </tr>
        ${renderFooter(associationName, branding?.footer ?? null, chromeAccent)}
      </table>
    </td></tr>
  </table>
</body>
</html>`
}

function btn(label: string, url: string): string {
  return `<table cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
    <tr><td class="email-btn" bgcolor="${ACCENT}" style="border-radius:6px;background:${ACCENT};">
      <a href="${url}" style="display:inline-block;padding:12px 28px;color:#fff;font-size:14px;font-weight:600;text-decoration:none;">${label}</a>
    </td></tr>
  </table>`
}

// QR d'entrée d'un billet — image hébergée (/api/public/billet/[token]/qr, les clients
// mail suppriment les data URIs) + lien vers la page publique du billet (/billet/[token])
// pour les clients qui bloquent les images distantes.
export type TicketQr = { imageUrl: string; pageUrl: string; name?: string }

function ticketQrSection(qrs: TicketQr[]): string {
  if (!qrs.length) return ""
  const blocks = qrs.map(qr => `
    <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 16px;">
      ${qrs.length > 1 && qr.name ? `<tr><td align="center" style="padding-bottom:6px;font-size:13px;font-weight:600;">${escapeHtml(qr.name)}</td></tr>` : ""}
      <tr><td align="center">
        <img src="${qr.imageUrl}" width="160" height="160" alt="QR code du billet" style="display:block;border:1px solid #e5e7eb;border-radius:8px;background:#fff;">
      </td></tr>
      <tr><td align="center" style="padding-top:6px;">
        <a href="${qr.pageUrl}" style="font-size:12px;color:#71717a;">Voir ${qrs.length > 1 ? "ce" : "mon"} billet en ligne</a>
      </td></tr>
    </table>`).join("")
  return `
    <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 24px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;box-sizing:border-box;">
      <tr><td align="center" style="padding-bottom:12px;">
        <span style="font-size:13px;color:#6b7280;">${qrs.length > 1 ? "Vos QR codes d'entrée" : "Votre QR code d'entrée"}</span>
      </td></tr>
      <tr><td>${blocks}</td></tr>
      <tr><td align="center">
        <span style="font-size:12px;color:#71717a;">Présentez ${qrs.length > 1 ? "ces QR codes" : "ce QR code"} à l'entrée de l'événement — l'organisateur ${qrs.length > 1 ? "les" : "le"} scannera pour valider votre présence.</span>
      </td></tr>
    </table>`
}

// ─── Templates ────────────────────────────────────────────────────────────────

export function welcomeEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  hasPortalAccess: boolean
  portalUrl:       string
  branding?:       EmailBranding
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Bienvenue, ${p.firstName} !</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Vous avez été ajouté(e) comme membre de <strong>${p.associationName}</strong>.
      ${p.hasPortalAccess
        ? "Vous pouvez accéder à votre espace membre pour consulter les événements, actualités et gérer votre adhésion."
        : "N'hésitez pas à contacter votre association pour toute question."}
    </p>
    ${p.hasPortalAccess ? btn("Accéder à mon espace", p.portalUrl) : ""}
    ${p.hasPortalAccess
      ? `<p style="margin:0;font-size:13px;color:#71717a;">Connectez-vous avec l'adresse <strong>${p.email}</strong>.</p>`
      : ""}`
  return {
    to:       p.email,
    subject:  `Bienvenue dans ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function invitationEmail(p: {
  firstName:       string
  email:           string
  password:        string
  associationName: string
  role:            string
  loginUrl:        string
  branding?:       EmailBranding
  // Set when a default cotisation was auto-created for this member — same reasoning as
  // portalWelcomeEmail's cotisation note. payUrl, when present, is the public tokenized
  // payment page (/cotisation/[token]) so the member can pay without logging in — the
  // credentials below stay available but stop being a prerequisite to paying.
  cotisation?: { amount: number; year: number; payUrl?: string }
}) {
  const isStaff   = p.role !== "MEMBRE"
  const roleLabel: Record<string, string> = {
    MEMBRE:     "membre",
    SECRETAIRE: "secrétaire",
    EQUIPE:     "membre de l'équipe",
    TRESORIER:  "trésorier",
    PRESIDENT:  "président",
    ADMIN:      "administrateur",
  }
  const label   = roleLabel[p.role] ?? p.role.toLowerCase()
  const context = isStaff
    ? `Vous avez été invité(e) en tant que <strong>${label}</strong> de <strong>${p.associationName}</strong>. Vous pouvez accéder à l'espace de gestion de l'association.`
    : `Vous avez été invité(e) comme <strong>${label}</strong> de <strong>${p.associationName}</strong>. Vous pouvez accéder à votre espace membre pour consulter les événements, actualités et gérer votre adhésion.`

  const cotisationNote = p.cotisation ? `
    <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:14px 16px;">
      Une cotisation ${p.cotisation.year} de <strong>${p.cotisation.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}</strong> vous attend — ${p.cotisation.payUrl
        ? "réglable en ligne dès maintenant, sans connexion :"
        : "réglable directement depuis votre espace membre, onglet « Cotisation »."}
    </p>
    ${p.cotisation.payUrl ? btn("Régler ma cotisation", p.cotisation.payUrl) : ""}` : ""

  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Bienvenue, ${p.firstName} !</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">${context}</p>
    ${cotisationNote}
    ${btn(isStaff ? "Accéder à la gestion" : "Accéder à mon espace", p.loginUrl)}
    <table cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#f4f4f5;border-radius:8px;padding:16px 20px;width:100%;">
      <tr>
        <td style="font-size:13px;color:#71717a;padding-bottom:6px;">Vos identifiants de connexion</td>
      </tr>
      <tr>
        <td style="font-size:14px;"><strong>Email :</strong> ${p.email}</td>
      </tr>
      <tr>
        <td style="font-size:14px;padding-top:4px;"><strong>Mot de passe :</strong> ${p.password}</td>
      </tr>
    </table>
    <p style="margin:0;font-size:13px;color:#71717a;">Nous vous recommandons de changer votre mot de passe après votre première connexion. Vous pouvez également utiliser <a href="${p.loginUrl.replace(/\/login.*/, "/forgot-password")}" style="color:#18181b;">mot de passe oublié</a> à tout moment.</p>`

  return {
    to:       p.email,
    subject:  `Invitation — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function rsvpConfirmationEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  eventTitle:      string
  eventDate:       Date
  eventLocation:   string | null
  portalUrl:       string
  // Only set for public/guest registrations (no portal account to cancel from) — see
  // src/app/api/public/cancel-ticket/[token]/route.ts.
  cancelUrl?:      string
  // QR d'entrée du billet — absent pour les rows créées avant la fonctionnalité.
  ticketQr?:       TicketQr
  branding?:       EmailBranding
}) {
  const dateStr = p.eventDate.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" })
  const timeStr = p.eventDate.toLocaleTimeString("fr-FR", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Participation confirmée</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre participation à l'événement suivant a bien été enregistrée.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Événement</span>
        <span style="font-size:15px;font-weight:600;">${p.eventTitle}</span>
      </td></tr>
      <tr><td style="padding-bottom:${p.eventLocation ? "10px" : "0"};">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Date</span>
        <span style="font-size:14px;">${dateStr} à ${timeStr}</span>
      </td></tr>
      ${p.eventLocation ? `<tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Lieu</span>
        <span style="font-size:14px;">${p.eventLocation}</span>
      </td></tr>` : ""}
    </table>
    ${p.ticketQr ? ticketQrSection([p.ticketQr]) : ""}
    ${btn("Voir l'événement", p.portalUrl)}
    ${p.cancelUrl ? `<p style="margin:0;font-size:12px;color:#71717a;">Un empêchement ? <a href="${p.cancelUrl}" style="color:#71717a;">Annuler ma participation</a>.</p>` : ""}`
  return {
    to:       p.email,
    subject:  `Confirmation — ${p.eventTitle}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Distinct from rsvpConfirmationEmail on purpose — a waitlisted registrant never got a real
// seat (no QR ticket to show, and no payment was taken), so the wording and layout can't
// just be a copy with a different heading. See Evenement.waitlistEnabled.
export function waitlistConfirmationEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  eventTitle:      string
  eventDate:       Date
  eventLocation:   string | null
  portalUrl:       string
  // Only set for public/guest registrations (no portal account to leave the waitlist
  // from) — see rsvpConfirmationEmail's own cancelUrl comment above.
  cancelUrl?:      string
  branding?:       EmailBranding
}) {
  const dateStr = p.eventDate.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" })
  const timeStr = p.eventDate.toLocaleTimeString("fr-FR", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Vous êtes sur liste d'attente</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>L'événement suivant est complet. Votre demande a été ajoutée à la liste d'attente
      — nous vous contacterons si une place se libère.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Événement</span>
        <span style="font-size:15px;font-weight:600;">${p.eventTitle}</span>
      </td></tr>
      <tr><td style="padding-bottom:${p.eventLocation ? "10px" : "0"};">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Date</span>
        <span style="font-size:14px;">${dateStr} à ${timeStr}</span>
      </td></tr>
      ${p.eventLocation ? `<tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Lieu</span>
        <span style="font-size:14px;">${p.eventLocation}</span>
      </td></tr>` : ""}
    </table>
    ${btn("Voir l'événement", p.portalUrl)}
    ${p.cancelUrl ? `<p style="margin:16px 0 0;font-size:12px;color:#71717a;">Un empêchement ? <a href="${p.cancelUrl}" style="color:#71717a;">Quitter la liste d'attente</a>.</p>` : ""}`
  return {
    to:       p.email,
    subject:  `Liste d'attente — ${p.eventTitle}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function sondageInvitationEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  sondageTitle:    string
  deadline:        Date | null
  portalUrl:       string
  branding?:       EmailBranding
}) {
  const deadlineStr = p.deadline
    ? p.deadline.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" })
    : null
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Nouveau sondage</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br><strong>${p.associationName}</strong> vous invite à répondre au sondage suivant.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td style="padding-bottom:${deadlineStr ? "10px" : "0"};">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Sondage</span>
        <span style="font-size:15px;font-weight:600;">${p.sondageTitle}</span>
      </td></tr>
      ${deadlineStr ? `<tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Date limite</span>
        <span style="font-size:14px;">${deadlineStr}</span>
      </td></tr>` : ""}
    </table>
    ${btn("Répondre au sondage", p.portalUrl)}`
  return {
    to:       p.email,
    subject:  `Sondage — ${p.sondageTitle}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function checkInReceiptEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  eventTitle:      string
  eventDate:       Date
  branding?:       EmailBranding
}) {
  const dateStr = p.eventDate.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Présence enregistrée ✓</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre présence au <strong>${p.eventTitle}</strong> du ${dateStr} a bien été enregistrée.
    </p>
    <p style="margin:0;font-size:13px;color:#71717a;">
      Merci de votre participation !
    </p>`
  return {
    to:       p.email,
    subject:  `Présence confirmée — ${p.eventTitle}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function paymentConfirmationEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  amount:          number | null
  period:          string | null
  paidAt:          Date
  branding?:       EmailBranding
  // Lien vers la carte de membre dans l'espace membre (/portal/[slug]/carte) — uniquement
  // renseigné quand la carte existe vraiment à l'envoi (voir isMemberCardAvailable) : un
  // paiement encaissé ne suffit pas, l'association peut ne pas avoir activé la carte et un
  // membre suspendu n'en a pas non plus.
  memberCardUrl?:  string
}) {
  const amountStr = p.amount != null
    ? Number(p.amount).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
    : "—"
  const dateStr = p.paidAt.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })
  // Le saut de ligne est porté par le fragment lui-même, pas par le gabarit : sans carte,
  // l'email doit rester exactement celui d'avant, à l'octet près.
  const memberCardButton = p.memberCardUrl ? `\n    ${btn("Voir ma carte de membre", p.memberCardUrl)}` : ""
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Paiement reçu</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre cotisation a bien été reçue. Merci !
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      ${p.period ? `<tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Période</span>
        <span style="font-size:14px;">${p.period}</span>
      </td></tr>` : ""}
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Montant</span>
        <span style="font-size:16px;font-weight:700;">${amountStr}</span>
      </td></tr>
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Date de paiement</span>
        <span style="font-size:14px;">${dateStr}</span>
      </td></tr>
    </table>${memberCardButton}
    <p style="margin:0;font-size:13px;color:#71717a;">Conservez cet email comme confirmation de paiement.</p>`
  return {
    to:       p.email,
    subject:  `Confirmation de cotisation — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function eventReminderEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  eventTitle:      string
  eventDate:       Date
  eventLocation:   string | null
  portalUrl:       string
  daysBefore?:     number
  branding?:       EmailBranding
}) {
  const days = p.daysBefore ?? 1
  const whenLabel = days === 0
    ? "aujourd'hui"
    : days === 1
      ? "demain"
      : `dans ${days} jours`
  const timeStr = p.eventDate.toLocaleTimeString("fr-FR", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit" })
  const dateStr = p.eventDate.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, weekday: "long", day: "numeric", month: "long" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Rappel — ${whenLabel}</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Nous vous rappelons que vous participez à l'événement suivant <strong>${whenLabel}</strong>.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Événement</span>
        <span style="font-size:15px;font-weight:600;">${p.eventTitle}</span>
      </td></tr>
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Date</span>
        <span style="font-size:14px;">${dateStr} à ${timeStr}</span>
      </td></tr>
      ${p.eventLocation ? `<tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Lieu</span>
        <span style="font-size:14px;">${p.eventLocation}</span>
      </td></tr>` : ""}
    </table>
    ${btn("Voir les détails", p.portalUrl)}`
  return {
    to:       p.email,
    subject:  `Rappel — ${p.eventTitle} (${whenLabel})`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function eventReviewRequestEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  eventTitle:      string
  eventDate:       Date
  reviewUrl:       string
  branding?:       EmailBranding
}) {
  const dateStr = p.eventDate.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Votre avis compte</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Merci d'avoir participé à <strong>${p.eventTitle}</strong> le ${dateStr}.
      Pouvez-vous prendre un instant pour nous donner votre avis ?
    </p>
    <p style="margin:0 0 20px;font-size:13px;line-height:1.6;color:#6b7280;">
      Votre avis pourra être publié sur le site et les réseaux sociaux de l'association, avec votre autorisation.
    </p>
    ${btn("Donner mon avis", p.reviewUrl)}`
  return {
    to:       p.email,
    subject:  `Votre avis sur ${p.eventTitle}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Adresse de contact de l'équipe Formwise, donnée aux nouvelles associations dans l'e-mail de
// bienvenue (lien « par e-mail »).
export const FORMWISE_CONTACT_EMAIL = "contactformwise@gmail.com"

export function adminWelcomeEmail(p: {
  email:           string
  associationName: string
  // Tableau de bord (bouton « Configurer mon espace ») et même page avec le Centre d'aide
  // ouvert (?aide=1, voir help-button.tsx) — URLs absolues, construites par /api/register.
  dashboardUrl:    string
  helpCenterUrl:   string
  trialDays:       number
  // The standard signup collects no card (see /api/register) — the admin has to know
  // that continuing after the trial is a deliberate step on their side, not automatic.
  hasPaymentMethod: boolean
}) {
  const name      = escapeHtml(p.associationName)
  const paragraph = (html: string) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3f3f46;">${html}</p>`
  const link      = (href: string, label: string) =>
    `<a href="${href}" style="color:${ACCENT};font-weight:600;text-decoration:underline;">${label}</a>`

  // trialDays: 0 means the account started on a paid custom-pricing offer instead of the
  // standard trial (see /api/register's offerToken branch) — no trial paragraph to show.
  const trialParagraph = p.trialDays > 0
    ? paragraph(p.hasPaymentMethod
        ? `Vous bénéficiez de <strong>${p.trialDays} jours d'essai gratuit</strong>. Vous pouvez changer de formule à tout moment depuis <strong>Paramètres → Abonnement</strong>.`
        : `Vous bénéficiez de <strong>${p.trialDays} jours d'essai gratuit</strong>. Si vous souhaitez continuer après l'essai, vous pouvez choisir votre formule et ajouter un moyen de paiement depuis <strong>Paramètres → Abonnement</strong>.`)
    : ""

  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Bienvenue sur ${APP_NAME}, ${name} !</h2>
    ${paragraph(`Nous sommes ravis de vous accueillir sur ${APP_NAME} !`)}
    ${paragraph(`Avec ${APP_NAME}, vous pouvez gérer vos membres et leurs cotisations, collecter des dons et organiser vos événements.`)}
    ${paragraph(`Pour configurer votre espace, consultez la rubrique <strong>« Premiers pas »</strong> dans votre tableau de bord et laissez-vous guider. Vous pourrez y renseigner les informations de votre association, importer vos membres ou créer votre premier formulaire d'adhésion.`)}
    ${btn("Configurer mon espace", p.dashboardUrl)}
    ${trialParagraph}
    ${paragraph(`Retrouvez nos guides pratiques dans le ${link(p.helpCenterUrl, "Centre d'aide")} et découvrez les dernières fonctionnalités dans la rubrique <strong>Nouveautés</strong>.`)}
    ${paragraph(`Besoin d'aide ? Écrivez-nous ${link(`mailto:${FORMWISE_CONTACT_EMAIL}`, "par e-mail")} ou ouvrez <strong>Support → Nouvelle communication</strong> depuis votre espace ${APP_NAME}.`)}
    <p style="margin:0;font-size:15px;line-height:1.6;color:#3f3f46;">À bientôt,<br>L'équipe ${APP_NAME}</p>`
  return {
    to:       p.email,
    subject:  `Bienvenue sur ${APP_NAME}, ${p.associationName} !`,
    html:     layout(APP_NAME, content),
  }
}

export function subscriptionPaymentFailedEmail(p: {
  email:           string
  associationName: string
  amount:          number | null
  attemptCount:    number
  nextAttemptAt:   Date | null
  billingUrl:      string
}) {
  const amountStr = p.amount != null
    ? p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
    : "—"
  const nextAttemptStr = p.nextAttemptAt
    ? p.nextAttemptAt.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })
    : null
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Le paiement de votre abonnement a échoué</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Le prélèvement de <strong>${amountStr}</strong> pour l'abonnement ${APP_NAME} de
      <strong>${p.associationName}</strong> n'a pas pu être effectué${p.attemptCount > 1 ? ` (tentative n°${p.attemptCount})` : ""}.<br>
      ${nextAttemptStr
        ? `Un nouvel essai automatique aura lieu le <strong>${nextAttemptStr}</strong>.`
        : "Mettez à jour votre moyen de paiement dès que possible pour éviter une suspension de l'accès."}
    </p>
    ${btn("Mettre à jour mon moyen de paiement", p.billingUrl)}
    <p style="margin:0;font-size:13px;color:#71717a;">
      L'accès au tableau de bord sera suspendu si le paiement continue d'échouer.
    </p>`
  return {
    to:      p.email,
    subject: `Échec de paiement — ${p.associationName}`,
    html:    layout(APP_NAME, content),
  }
}

// Sent from the backoffice (see /api/backoffice/pricing-offers/[id]/notify-payment-method)
// when staff convert a negotiated PricingOffer to standard pricing and the association has
// no card on file yet — distinct from trialEndingNoPaymentMethodEmail below, which is
// automatic and trial-specific; this one is a manual, staff-triggered nudge.
export function pricingOfferPaymentMethodReminderEmail(p: {
  email:           string
  associationName: string
  billingUrl:      string
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Ajoutez un moyen de paiement</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      L'abonnement ${APP_NAME} de <strong>${p.associationName}</strong> va prochainement
      basculer sur une tarification standard. Ajoutez une carte bancaire dès maintenant pour
      que la transition se fasse sans interruption d'accès.
    </p>
    ${btn("Gérer mon abonnement", p.billingUrl)}`
  return {
    to:      p.email,
    subject: `Ajoutez un moyen de paiement — ${p.associationName}`,
    html:    layout(APP_NAME, content),
  }
}

// 3 days before a card-free trial ends (customer.subscription.trial_will_end) — only sent
// while there is still no payment method on file, see src/lib/webhook/platform-trial.ts.
export function trialEndingNoPaymentMethodEmail(p: {
  email:           string
  associationName: string
  trialEndsAt:     Date | null
  billingUrl:      string
}) {
  const dateStr = p.trialEndsAt
    ? p.trialEndsAt.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })
    : null
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Votre essai gratuit se termine ${dateStr ? `le ${dateStr}` : "bientôt"}</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      L'essai gratuit de <strong>${p.associationName}</strong> sur ${APP_NAME} touche à sa fin et aucun moyen de paiement n'est enregistré.<br>
      Ajoutez-en un avant cette date pour conserver l'accès à votre tableau de bord — sans cela, l'accès sera suspendu à la fin de l'essai. Vos données seront conservées.
    </p>
    ${btn("Ajouter un moyen de paiement", p.billingUrl)}
    <p style="margin:0;font-size:13px;color:#71717a;">
      Aucun prélèvement n'aura lieu avant la fin de l'essai.
    </p>`
  return {
    to:      p.email,
    subject: `Votre essai gratuit se termine bientôt — ${p.associationName}`,
    html:    layout(APP_NAME, content),
  }
}

// A card-free trial reached its end with still no payment method and Stripe cancelled the
// subscription (see src/lib/webhook/platform-trial.ts) — the admin is now locked out on
// the standby screen and this is how they learn why.
export function trialExpiredEmail(p: {
  email:           string
  associationName: string
  subscribeUrl:    string
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Votre essai gratuit est terminé</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      L'essai gratuit de <strong>${p.associationName}</strong> sur ${APP_NAME} est arrivé à son terme sans moyen de paiement enregistré, et l'accès au tableau de bord est suspendu.<br>
      Vos données sont conservées : choisissez une formule et ajoutez un moyen de paiement pour reprendre là où vous en étiez.
    </p>
    ${btn("Choisir une formule", p.subscribeUrl)}
    <p style="margin:0;font-size:13px;color:#71717a;">
      Vous pouvez aussi exporter vos données à tout moment après connexion.
    </p>`
  return {
    to:      p.email,
    subject: `Votre essai gratuit est terminé — ${p.associationName}`,
    html:    layout(APP_NAME, content),
  }
}

// FORM-130 — three fixed templates for the stalled-signup nudge sweep (src/app/api/cron/
// stalled-signup-nudge-sweep/route.ts). Traced from two real organic trials (ACFOM, Dac
// Academy) that both did genuine setup work then stalled right before importing their real
// member base — each template points straight at the unfinished step instead of the generic
// adminWelcomeEmail. No association branding (same reasoning as trialEndingNoPaymentMethodEmail
// above): this is a platform nudge to the admin, not the association messaging its own members.

export function stalledSignupPaperFormEmail(p: {
  email:           string
  associationName: string
  templateName:    string
  importUrl:       string
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Il ne manque plus que votre liste de membres</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Vous avez créé le modèle de fiche papier <strong>${escapeHtml(p.templateName)}</strong> pour <strong>${p.associationName}</strong>,
      mais aucun membre n'a encore été importé à partir de fiches scannées.<br>
      Reprenez où vous en étiez pour faire entrer vos membres réels dans ${APP_NAME}.
    </p>
    ${btn("Importer mes fiches papier", p.importUrl)}`
  return {
    to:      p.email,
    subject: `Il ne manque plus que l'import de vos membres — ${p.associationName}`,
    html:    layout(APP_NAME, content),
  }
}

export function stalledSignupMembershipFormEmail(p: {
  email:           string
  associationName: string
  formTitle:       string
  formUrl:         string
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Votre formulaire d'adhésion est prêt, mais encore sans inscrits</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Le formulaire <strong>${escapeHtml(p.formTitle)}</strong> est publié pour <strong>${p.associationName}</strong>,
      mais personne ne s'est encore inscrit.<br>
      Partagez-le à vos membres ou ajoutez-les vous-même pour que votre compte prenne vie.
    </p>
    ${btn("Voir mon formulaire d'adhésion", p.formUrl)}`
  return {
    to:      p.email,
    subject: `Votre formulaire d'adhésion attend ses premiers inscrits — ${p.associationName}`,
    html:    layout(APP_NAME, content),
  }
}

export function stalledSignupGenericEmail(p: {
  email:           string
  associationName: string
  dashboardUrl:    string
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Reprenez où vous en étiez</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Vous avez commencé à configurer <strong>${p.associationName}</strong> sur ${APP_NAME}, mais votre compte n'a encore
      aucun membre réel.<br>
      Ajoutez vos premiers membres pour profiter du suivi des cotisations, des dons et des communications.
    </p>
    ${btn("Retourner à mon tableau de bord", p.dashboardUrl)}`
  return {
    to:      p.email,
    subject: `Reprenez où vous en étiez — ${p.associationName}`,
    html:    layout(APP_NAME, content),
  }
}

// FORM-132 — sent once, 5 days after Association.subscriptionCancelledAt, by the
// churn-feedback-sweep cron. Each reason is its own plain-text link (not btn(), which is
// meant for a single primary CTA — five identical heavy buttons would fight each other for
// attention) carrying the token + reason as a query string; clicking one is the entire
// submission; a lighter link underneath goes straight to the free-text page for whoever
// would rather explain in their own words.
export function churnFeedbackRequestEmail(p: {
  email:           string
  associationName: string
  reasons:         { label: string; url: string }[]
  writeInUrl:      string
}) {
  const reasonItems = p.reasons
    .map(r => `<li style="margin:0 0 10px;"><a href="${r.url}" style="color:${ACCENT};font-weight:600;font-size:14px;text-decoration:none;">${escapeHtml(r.label)}</a></li>`)
    .join("")
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Pourquoi n'avez-vous pas continué ?</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Votre abonnement <strong>${p.associationName}</strong> sur ${APP_NAME} a été résilié. Un retour rapide nous aiderait
      beaucoup à améliorer le produit — un simple clic sur la raison qui correspond le mieux suffit :
    </p>
    <ul style="margin:0 0 20px;padding:0;list-style:none;">
      ${reasonItems}
    </ul>
    <p style="margin:0;font-size:13px;color:#71717a;">
      <a href="${p.writeInUrl}" style="color:#71717a;text-decoration:underline;">Je préfère l'expliquer avec mes propres mots</a>
    </p>`
  return {
    to:      p.email,
    subject: `Un petit retour sur votre expérience — ${p.associationName}`,
    html:    layout(APP_NAME, content),
  }
}

export function passwordResetEmail(p: {
  email:        string
  resetUrl:     string
  accountLabel: string
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Réinitialisation du mot de passe</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Vous avez demandé à réinitialiser le mot de passe associé à <strong>${p.email}</strong>
      pour le compte lié à <strong>${p.accountLabel}</strong>.<br>
      Si vous avez plusieurs comptes avec cet email, vous recevrez un lien distinct pour chacun —
      utilisez bien celui-ci pour réinitialiser ce compte précis.<br>
      Cliquez sur le bouton ci-dessous pour choisir un nouveau mot de passe.
    </p>
    ${btn("Réinitialiser mon mot de passe", p.resetUrl)}
    <p style="margin:0;font-size:13px;color:#71717a;">
      Ce lien est valable <strong>1 heure</strong>. Si vous n'avez pas fait cette demande, ignorez cet email.
    </p>`
  return {
    to:      p.email,
    subject: `Réinitialisation de votre mot de passe ${APP_NAME} — ${p.accountLabel}`,
    html:    layout(APP_NAME, content),
  }
}

export function portalWelcomeEmail(p: {
  firstName:       string
  email:           string
  password:        string
  associationName: string
  loginUrl:        string
  branding?:       EmailBranding
  // Set when a default cotisation was auto-created for this member — surfaces it here
  // since it otherwise sits silently on their Cotisation tab until they think to check it.
  cotisation?: { amount: number; year: number }
}) {
  const cotisationNote = p.cotisation ? `
    <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#3f3f46;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:14px 16px;">
      Une cotisation ${p.cotisation.year} de <strong>${p.cotisation.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}</strong> vous attend — réglable directement depuis votre espace membre, onglet « Cotisation ».
    </p>` : ""
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Bienvenue, ${p.firstName} !</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Votre compte membre de <strong>${p.associationName}</strong> a été créé avec succès.<br>
      Voici vos identifiants de connexion :
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Email</span>
        <span style="font-size:14px;font-weight:600;">${p.email}</span>
      </td></tr>
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Mot de passe temporaire</span>
        <span style="font-size:18px;font-weight:700;letter-spacing:2px;font-family:monospace;">${p.password}</span>
      </td></tr>
    </table>
    ${cotisationNote}
    ${btn("Accéder à mon espace membre", p.loginUrl)}
    <p style="margin:0;font-size:13px;color:#71717a;">
      Nous vous recommandons de modifier votre mot de passe après la première connexion.
    </p>`
  return {
    to:       p.email,
    subject:  `Vos identifiants — Espace membre ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function customEmail(p: {
  associationName: string
  subject:         string
  bodyHtml:        string
  recipientEmail:  string
  branding?:       EmailBranding
}) {
  // Only here — this is the one email.ts function whose bodyHtml an admin actually wrote
  // (directly, or via an AutomationRule/MessageTemplate), so it's the only one a personal
  // sign-off belongs in. Rendered above the fixed footer disclaimer layout() always adds.
  const signature = p.branding?.signatureHtml
    ? `<div style="margin-top:24px;padding-top:20px;border-top:1px solid #e4e4e7;">${p.branding.signatureHtml}</div>`
    : ""
  return {
    to:       p.recipientEmail,
    subject:  p.subject,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, p.bodyHtml + signature, p.branding),
  }
}

// Emails sent by Formwise Support staff to an association's managers/members. Deliberately
// never passes `branding` — this must never appear to come from the association itself.
// Unlike customEmail() above, `bodyHtml` here is actually plain text from the backoffice
// composer's <textarea> (see support-email-composer.tsx) — escaped and wrapped in
// white-space:pre-wrap so line breaks survive and stray "<"/">" characters can't break the
// layout, matching the convention already used for support-ticket notification emails
// (supportTicketStaffEmail above).
export function supportEmail(p: {
  subject:        string
  bodyHtml:       string
  recipientEmail: string
}) {
  const content = `<div style="font-size:15px;line-height:1.6;color:#18181b;white-space:pre-wrap;">${escapeHtml(p.bodyHtml)}</div>`
  return {
    to:       p.recipientEmail,
    subject:  p.subject,
    html:    layout("Support Formwise", content),
  }
}

export function ticketPurchaseEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  eventTitle:      string
  eventDate:       Date
  eventLocation:   string | null
  amount:          number
  quantity:        number
  paidAt:          Date
  portalUrl:       string
  // Only set for public/guest tickets (no portal account to cancel from) — see
  // src/app/api/public/cancel-ticket/[token]/route.ts.
  cancelUrl?:      string
  // Un QR d'entrée par billet de la commande — un seul pour les emails par participant
  // (commandes publiques), potentiellement plusieurs pour l'email combiné de l'acheteur
  // portail (son billet + ceux de ses invités, identifiés par `name`).
  ticketQrs?:      TicketQr[]
  branding?:       EmailBranding
}) {
  const dateStr   = p.eventDate.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" })
  const timeStr   = p.eventDate.toLocaleTimeString("fr-FR", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit" })
  const amountStr = Number(p.amount).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const qtyLine   = p.quantity > 1 ? `<tr><td style="padding-bottom:10px;">
    <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Nombre de billets</span>
    <span style="font-size:14px;font-weight:600;">${p.quantity}</span>
  </td></tr>` : ""
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Billet confirmé !</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre paiement a été accepté. Voici votre confirmation de billet.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Événement</span>
        <span style="font-size:15px;font-weight:600;">${p.eventTitle}</span>
      </td></tr>
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Date</span>
        <span style="font-size:14px;">${dateStr} à ${timeStr}</span>
      </td></tr>
      ${p.eventLocation ? `<tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Lieu</span>
        <span style="font-size:14px;">${p.eventLocation}</span>
      </td></tr>` : ""}
      ${qtyLine}
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Montant payé</span>
        <span style="font-size:16px;font-weight:700;">${amountStr}</span>
      </td></tr>
    </table>
    ${p.ticketQrs?.length ? ticketQrSection(p.ticketQrs) : ""}
    <p style="margin:0 0 16px;font-size:13px;color:#71717a;">Conservez cet email comme preuve d'achat.</p>
    ${btn("Voir mes événements", p.portalUrl)}
    ${p.cancelUrl ? `<p style="margin:0;font-size:12px;color:#71717a;">Un empêchement ? <a href="${p.cancelUrl}" style="color:#71717a;">Annuler et être remboursé</a>.</p>` : ""}`
  return {
    to:       p.email,
    subject:  `Billet confirmé — ${p.eventTitle}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Standalone "here is your entry QR" email, for tickets that already got their
// confirmation email before QR codes existed (Participation.ticketToken was backfilled
// afterwards) — sent per event by the organizer from présences → "Envoyer les QR
// manquants" (/api/evenements/[id]/send-tickets).
export function ticketQrDeliveryEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  eventTitle:      string
  eventDate:       Date
  eventLocation:   string | null
  ticketQr:        TicketQr
  branding?:       EmailBranding
}) {
  const dateStr = p.eventDate.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" })
  const timeStr = p.eventDate.toLocaleTimeString("fr-FR", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Votre QR code d'entrée</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre inscription à « ${p.eventTitle} » est bien enregistrée.
      Voici le QR code d'entrée de votre billet — il vous sera demandé à l'entrée de l'événement.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Événement</span>
        <span style="font-size:15px;font-weight:600;">${p.eventTitle}</span>
      </td></tr>
      <tr><td style="padding-bottom:${p.eventLocation ? "10px" : "0"};">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Date</span>
        <span style="font-size:14px;">${dateStr} à ${timeStr}</span>
      </td></tr>
      ${p.eventLocation ? `<tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Lieu</span>
        <span style="font-size:14px;">${p.eventLocation}</span>
      </td></tr>` : ""}
    </table>
    ${ticketQrSection([p.ticketQr])}
    <p style="margin:0;font-size:13px;color:#71717a;">Conservez cet email — vous avez déjà reçu votre confirmation d'inscription, celui-ci contient uniquement votre QR code d'entrée.</p>`
  return {
    to:       p.email,
    subject:  `Votre QR code d'entrée — ${p.eventTitle}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function cancellationConfirmationEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  eventTitle:      string
  refunded:        boolean
  amount?:         number
  branding?:       EmailBranding
}) {
  const amountStr = p.amount != null ? Number(p.amount).toLocaleString("fr-FR", { style: "currency", currency: "EUR" }) : null
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Inscription annulée</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre inscription à « ${p.eventTitle} » a bien été annulée.
    </p>
    ${p.refunded && amountStr ? `<p style="margin:0;font-size:14px;color:#3f3f46;">Un remboursement de <strong>${amountStr}</strong> a été initié — comptez quelques jours ouvrés pour qu'il apparaisse sur votre compte.</p>` : ""}`
  return {
    to:       p.email,
    subject:  `Annulation confirmée — ${p.eventTitle}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function meetingInviteEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  meetingTitle:    string
  scheduledAt:     Date | null
  instant:         boolean
  portalUrl:       string
  branding?:       EmailBranding
}) {
  const whenStr = p.instant
    ? "maintenant"
    : p.scheduledAt
      ? p.scheduledAt.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" }) +
        " à " +
        p.scheduledAt.toLocaleTimeString("fr-FR", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit" })
      : "prochainement"

  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Vous êtes invité(e) à une réunion</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br><strong>${p.associationName}</strong> vous invite à participer à la réunion suivante.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Réunion</span>
        <span style="font-size:15px;font-weight:600;">${p.meetingTitle}</span>
      </td></tr>
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Date</span>
        <span style="font-size:14px;">${whenStr}</span>
      </td></tr>
    </table>
    ${btn("Rejoindre la réunion", p.portalUrl)}`
  return {
    to:       p.email,
    subject:  `Invitation — ${p.meetingTitle}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

const OFFLINE_PAYMENT_METHOD_LABEL: Record<"ESPECES" | "CHEQUE" | "VIREMENT", string> = {
  ESPECES: "espèces", CHEQUE: "chèque", VIREMENT: "virement",
}

// Sent right after an offline (espèces/chèque/virement) don is submitted on the public
// form — before any admin has confirmed receipt, so unlike donConfirmationEmail this never
// claims the don is received yet, and never attaches a fiscal receipt (see checkout/
// route.ts's offline branch). donConfirmationEmail follows once an admin encaisses it
// (/api/dons/[id]/encaisser) or, for a Stripe don, as soon as the webhook confirms payment.
export function donPendingEmail(p: {
  firstName:            string
  email:                string
  associationName:      string
  amount:               number
  paymentMethod:        "ESPECES" | "CHEQUE" | "VIREMENT"
  offlineInstructions?: string | null
  branding?:            EmailBranding
}) {
  const amountStr   = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const methodLabel = OFFLINE_PAYMENT_METHOD_LABEL[p.paymentMethod]

  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Merci pour votre don !</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Nous vous remercions chaleureusement pour votre don de
      <strong>${amountStr}</strong> à <strong>${p.associationName}</strong>. Votre soutien est
      précieux et contribue aux actions et aux projets de notre association.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Montant</span>
        <span style="font-size:20px;font-weight:700;">${amountStr}</span>
      </td></tr>
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Moyen de paiement choisi</span>
        <span style="font-size:14px;">Vous avez choisi de régler votre don par ${methodLabel}.</span>
      </td></tr>
    </table>
    ${p.offlineInstructions ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;">
      Voici les instructions communiquées par l'association :<br>${escapeHtml(p.offlineInstructions)}
    </p>` : ""}
    <p style="margin:0 0 20px;font-size:13px;color:#71717a;">
      Votre don sera considéré comme définitivement reçu une fois le paiement réceptionné et
      validé par l'association.
    </p>
    <p style="margin:16px 0 0;font-size:12px;color:#71717a;">Encore merci pour votre générosité et votre soutien.</p>`

  return {
    to:       p.email,
    subject:  `Merci pour votre don à ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function donConfirmationEmail(p: {
  firstName:           string
  email:               string
  associationName:     string
  amount:              number
  paidAt:              Date
  canIssueTaxReceipts: boolean
  receiptNumber?:      string
  donorType?:          "INDIVIDUAL" | "COMPANY"
  // Set only when the tier's receiptMode is "PARTIAL" (e.g. a gala ticket where part of
  // the price pays for the meal received in return) — only this portion is fiscally
  // deductible, and the PDF receipt itself already shows this figure, not p.amount. The
  // email must say the same thing or it contradicts its own attachment.
  deductibleAmount?:   number
  branding?:           EmailBranding
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const dateStr   = p.paidAt.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })

  const isPartial   = p.deductibleAmount != null && p.deductibleAmount < p.amount
  const deductibleStr = isPartial ? p.deductibleAmount!.toLocaleString("fr-FR", { style: "currency", currency: "EUR" }) : amountStr

  const receiptBlock = p.canIssueTaxReceipts
    ? `<p style="margin:16px 0 0;font-size:13px;color:#3f3f46;">
        Votre <strong>reçu fiscal</strong> ${p.receiptNumber ? `n° ${p.receiptNumber} ` : ""}est joint à cet email.<br>
        Sur le montant total de votre don, <strong>${deductibleStr}</strong> ouvrent droit à une réduction d'impôt, selon les conditions et règles fiscales en vigueur.<br>
        Nous vous invitons à conserver ce reçu fiscal comme justificatif de votre don.
      </p>`
    : ""

  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Merci pour votre don !</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre don à <strong>${p.associationName}</strong> a bien été reçu. Merci pour votre générosité !
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 16px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Montant</span>
        <span style="font-size:20px;font-weight:700;">${amountStr}</span>
      </td></tr>
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Date</span>
        <span style="font-size:14px;">${dateStr}</span>
      </td></tr>
    </table>
    ${receiptBlock}
    <p style="margin:16px 0 0;font-size:12px;color:#71717a;">Conservez cet email comme confirmation de votre don.</p>`

  return {
    to:       p.email,
    subject:  `Confirmation de don — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent to Association.donResponsable (see resolveDonResponsable/notifyDonResponsable) for
// every new don — offline (espèces/chèque/virement) right at submission, before any
// encaissement, online (Stripe) only once the webhook confirms payment, manual at the
// admin's choice. statusLabel carries whichever of those two states applies ("À recevoir" vs
// "Reçu") so the responsable never has to guess from the payment method alone.
export function donNewDonationAdminEmail(p: {
  email:           string
  associationName: string
  donorLabel:      string
  amount:          number
  paymentMethodLabel: string
  statusLabel:     string
  dashboardUrl:    string
  branding?:       EmailBranding
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })

  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Nouveau don</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      <strong>${escapeHtml(p.donorLabel)}</strong> vient de faire un don de <strong>${amountStr}</strong>
      à <strong>${escapeHtml(p.associationName)}</strong>.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:16px 20px;width:100%;box-sizing:border-box;">
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Montant</span>
        <span style="font-size:18px;font-weight:700;">${amountStr}</span>
      </td></tr>
      <tr><td style="padding-bottom:10px;">
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Moyen de paiement</span>
        <span style="font-size:14px;">${escapeHtml(p.paymentMethodLabel)}</span>
      </td></tr>
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Statut</span>
        <span style="font-size:14px;font-weight:600;">${escapeHtml(p.statusLabel)}</span>
      </td></tr>
    </table>
    ${btn("Voir le don", p.dashboardUrl)}`

  return {
    to:       p.email,
    subject:  `Nouveau don — ${amountStr}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

const INTERVAL_LABEL: Record<"MONTH" | "QUARTER" | "YEAR", string> = {
  MONTH: "mois", QUARTER: "trimestre", YEAR: "an",
}

export function donationSubscriptionStartedEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  amount:          number
  interval:        "MONTH" | "QUARTER" | "YEAR"
  cancelUrl:       string
  branding?:       EmailBranding
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Merci pour votre don régulier !</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre don récurrent à <strong>${p.associationName}</strong> est activé. Merci pour votre soutien continu !
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Montant prélevé chaque ${INTERVAL_LABEL[p.interval]}</span>
        <span style="font-size:20px;font-weight:700;">${amountStr}</span>
      </td></tr>
    </table>
    <p style="margin:0 0 20px;font-size:13px;color:#71717a;">
      Un reçu de confirmation vous sera envoyé à chaque prélèvement. Vous pouvez arrêter ce don à tout moment.
    </p>
    ${btn("Arrêter ce don récurrent", p.cancelUrl)}`
  return {
    to:       p.email,
    subject:  `Don récurrent activé — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function donationSubscriptionPaymentFailedEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  amount:          number
  nextAttemptAt:   Date | null
  cancelUrl:       string
  branding?:       EmailBranding
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const nextAttemptStr = p.nextAttemptAt
    ? p.nextAttemptAt.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })
    : null
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Le prélèvement de votre don n'a pas abouti</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Le prélèvement de <strong>${amountStr}</strong> pour votre don récurrent à
      <strong>${p.associationName}</strong> n'a pas pu être effectué.<br>
      ${nextAttemptStr
        ? `Un nouvel essai automatique aura lieu le <strong>${nextAttemptStr}</strong> — vérifiez que votre moyen de paiement est à jour.`
        : "Vérifiez que votre moyen de paiement est à jour."}
    </p>
    ${btn("Arrêter ce don récurrent", p.cancelUrl)}`
  return {
    to:       p.email,
    subject:  `Échec de prélèvement — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent once, right after handleCotisationSubscriptionCheckout creates the member's User —
// no password reminder (they chose it themselves on the public form, unlike the admin-
// generated one in invitationEmail).
export function membershipSubscriptionStartedEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  amount:          number
  loginUrl:        string
  branding?:       EmailBranding
  // Set only for a custom-duration MembershipTier (see MembershipTier.durationMonths) —
  // null/undefined/12 keeps the historical "chaque année" wording. Without this, a tier
  // billing every N<12 months would tell new members they're charged yearly, and the next
  // (actually N-month-later) charge would land looking like a billing mistake.
  durationMonths?: number | null
  // Same reasoning as membershipWelcomeEmail's own fields — see there.
  canIssueTaxReceipts?: boolean
  receiptMode?:         "NONE" | "FULL" | "PARTIAL"
  deductibleAmount?:    number
  // Same reasoning as membershipWelcomeEmail's own `license` field — see there.
  license?: { federation: string; season: string; declaredByMembre: boolean }
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const licenseSentence = p.license
    ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;">
        ${p.license.declaredByMembre
          ? `Votre licence ${p.license.federation} (${p.license.season}) déclarée est en attente de vérification par l'association.`
          : `Votre demande de licence ${p.license.federation} (${p.license.season}) a été enregistrée — l'association s'en occupe.`}
      </p>`
    : ""
  const cadenceLabel = p.durationMonths && p.durationMonths !== 12
    ? `Cotisation prélevée tous les ${p.durationMonths} mois`
    : "Cotisation prélevée chaque année"
  const showReceiptNotice = p.canIssueTaxReceipts && p.receiptMode && p.receiptMode !== "NONE"
  const isPartial      = p.receiptMode === "PARTIAL" && p.deductibleAmount != null
  const deductibleStr  = isPartial ? p.deductibleAmount!.toLocaleString("fr-FR", { style: "currency", currency: "EUR" }) : amountStr
  const receiptSentence = showReceiptNotice
    ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;">
        ${isPartial
          ? `Seule une partie de votre cotisation, <strong>${deductibleStr}</strong>, ouvre droit à un reçu fiscal — le solde correspond à une contrepartie.`
          : `Votre cotisation ouvre droit à un <strong>reçu fiscal</strong>.`}
        Vous pourrez le télécharger depuis votre espace membre après chaque prélèvement.
      </p>`
    : ""
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Bienvenue chez ${p.associationName} !</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre adhésion est activée et votre premier paiement a été reçu.
      Vous pouvez dès maintenant vous connecter à votre espace membre avec l'email et le mot
      de passe que vous avez choisis.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">${cadenceLabel}</span>
        <span style="font-size:20px;font-weight:700;">${amountStr}</span>
      </td></tr>
    </table>
    ${receiptSentence}
    ${licenseSentence}
    ${btn("Accéder à mon espace membre", p.loginUrl)}`
  return {
    to:       p.email,
    subject:  `Bienvenue chez ${p.associationName} !`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent for a MembershipForm signup that's active right away with no ongoing subscription
// behind it — a one-off paid tier, or a free tier under MembershipForm.validationMode
// IMMEDIATE. No password reminder, same reasoning as membershipSubscriptionStartedEmail.
export function membershipWelcomeEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  amount:          number
  // Set when a paid tier was settled offline (espèces/chèque/virement) — the Cotisation
  // stays EN_ATTENTE until an admin records the payment, so the wording can't claim it's
  // already been received the way the online/free branches can.
  offlinePending?:      boolean
  offlineInstructions?: string | null
  loginUrl:        string
  branding?:       EmailBranding
  // Full names of the other people registered in the same multi-registrant submission (see
  // consumeMembershipCheckoutDraft, "Ajouter un autre adhérent") — when set, the amount below
  // is the combined total for the whole group, not just this recipient, so it needs saying:
  // otherwise a visitor who paid once for 3 people sees one price with no explanation of why
  // it's higher than their own tier.
  otherRegistrants?: string[]
  // Snapshotted from MembershipTier.receiptMode/deductibleAmount at signup (see
  // checkout/route.ts and the webhook handlers) — mirrors donConfirmationEmail's own
  // isPartial/deductibleAmount reasoning. Unlike a Don, no PDF is generated yet at this
  // point (see recu-fiscal.ts — a Cotisation's receipt is only ever built on demand from
  // the portal), so this only announces eligibility, it never claims one is attached.
  canIssueTaxReceipts?: boolean
  receiptMode?:         "NONE" | "FULL" | "PARTIAL"
  deductibleAmount?:    number
  // Produits Boutique achetés en fin de formulaire (voir MembershipFormProduct) — amount déjà
  // en euros décimaux (converti depuis les centimes par createMembershipFormProductPurchase).
  // Pas de PDF/reçu Boutique séparé envoyé pour ça — une deuxième confirmation dans la même
  // minute lirait comme un doublon, voir membership-forms.ts.
  products?: { label: string; quantity: number; amount: number }[]
  // Options payantes et dons embarqués (MembershipTier.itemType ADDON/DONATION) inclus dans
  // `amount` ci-dessus — sans cette liste, un visiteur ayant coché un don voyait un montant
  // total présenté comme "sa cotisation" sans jamais savoir qu'une partie était en fait une
  // donation, encaissée et reçue séparément (voir createMembershipAddonPurchases). Chaque
  // don devient son propre Don, avec son propre reçu fiscal le jour de son encaissement — ce
  // montant-ci n'en est qu'un aperçu, jamais une confirmation en soi.
  addons?: { label: string; amount: number }[]
  // Lien vers la carte de membre dans l'espace membre (/portal/[slug]/carte) — renseigné
  // uniquement par les parcours où la carte est réellement disponible à l'envoi (voir
  // isMemberCardAvailable) : une adhésion gratuite ou déjà payée en ligne, jamais une
  // adhésion hors ligne en attente d'encaissement ni le premier mois d'un échéancier.
  memberCardUrl?: string
  // FORM-114 — set whenever this signup created a MembershipLicense (mandatory, or optional
  // and selected, or declared existing) — see resolveLicenseApplication. Without this, a
  // member who just declared "I already hold a license" had no confirmation anywhere that it
  // was recorded and is now pending the club's verification.
  license?: { federation: string; season: string; declaredByMembre: boolean }
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const licenseSentence = p.license
    ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;">
        ${p.license.declaredByMembre
          ? `Votre licence ${p.license.federation} (${p.license.season}) déclarée est en attente de vérification par l'association.`
          : `Votre demande de licence ${p.license.federation} (${p.license.season}) a été enregistrée — l'association s'en occupe.`}
      </p>`
    : ""
  // "le montant ci-dessous", not "votre cotisation" — that total can also carry an addon/don
  // embarqué (see addonsSentence), so it isn't always just the membership fee itself.
  const statusSentence = p.offlinePending
    ? ". Il vous reste à régler le montant ci-dessous, selon les instructions données plus bas."
    : p.amount > 0 ? " et votre paiement a bien été reçu." : "."
  const groupSentence = p.otherRegistrants && p.otherRegistrants.length > 0
    ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;">
        Ce montant couvre votre adhésion ainsi que celle de ${p.otherRegistrants.join(", ")}.
      </p>`
    : ""
  // Only announced once payment has actually settled (never for offlinePending, where
  // nothing's been received yet) and the association can even issue one at all.
  const showReceiptNotice = !p.offlinePending && p.amount > 0 && p.canIssueTaxReceipts
    && p.receiptMode && p.receiptMode !== "NONE"
  const isPartial      = p.receiptMode === "PARTIAL" && p.deductibleAmount != null
  const deductibleStr  = isPartial ? p.deductibleAmount!.toLocaleString("fr-FR", { style: "currency", currency: "EUR" }) : amountStr
  const receiptSentence = showReceiptNotice
    ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;">
        ${isPartial
          ? `Seule une partie de votre cotisation, <strong>${deductibleStr}</strong>, ouvre droit à un reçu fiscal — le solde correspond à une contrepartie.`
          : `Votre cotisation ouvre droit à un <strong>reçu fiscal</strong>.`}
        Vous pourrez le télécharger depuis votre espace membre.
      </p>`
    : ""
  const productsSentence = p.products && p.products.length > 0
    ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;">
        Ce montant inclut également : ${p.products.map(item => `${item.label}${item.quantity > 1 ? ` ×${item.quantity}` : ""}`).join(", ")}.
      </p>`
    : ""
  const addonsSentence = p.addons && p.addons.length > 0
    ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;">
        Ce montant inclut également : ${p.addons.map(item => `${item.label} (${item.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })})`).join(", ")}.
        ${p.offlinePending ? "Chaque élément fera l'objet d'une confirmation et, le cas échéant, d'un reçu séparés." : ""}
      </p>`
    : ""
  // Après le bouton d'accès à l'espace membre, jamais à sa place : se connecter reste l'action
  // principale de cet email (la page carte redirige elle-même vers le login). Le saut de ligne
  // est porté par le fragment, pour que l'email sans carte reste identique à l'octet près.
  const memberCardButton = p.memberCardUrl ? `\n    ${btn("Voir ma carte de membre", p.memberCardUrl)}` : ""
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Bienvenue chez ${p.associationName} !</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre adhésion est activée${statusSentence}
      Vous pouvez dès maintenant vous connecter à votre espace membre avec l'email et le mot
      de passe que vous avez choisis.
    </p>
    ${p.amount > 0 ? `<table cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">${p.offlinePending ? "Montant à régler" : "Montant réglé"}</span>
        <span style="font-size:20px;font-weight:700;">${amountStr}</span>
      </td></tr>
    </table>` : ""}
    ${groupSentence}
    ${productsSentence}
    ${addonsSentence}
    ${receiptSentence}
    ${licenseSentence}
    ${p.offlinePending && p.offlineInstructions ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;">${p.offlineInstructions}</p>` : ""}
    ${btn("Accéder à mon espace membre", p.loginUrl)}${memberCardButton}`
  return {
    to:       p.email,
    subject:  `Bienvenue chez ${p.associationName} !`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent instead of membershipWelcomeEmail when MembershipForm.validationMode is "REQUEST" and
// the tier is free (see checkout/route.ts's willBeImmediate) — no User/password exists yet at
// this point, so unlike membershipWelcomeEmail there is no login link here: the account only
// gets created once an admin approves the request (see PATCH /api/membres/[id]'s isApproval
// branch, which sends its own invitationEmail with real credentials at that point).
export function membershipPendingValidationEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  formTitle:       string
  branding?:       EmailBranding
  // Same reasoning as membershipWelcomeEmail's own field — see there.
  otherRegistrants?: string[]
}) {
  const groupSentence = p.otherRegistrants && p.otherRegistrants.length > 0
    ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#3f3f46;">
        Cette demande couvre également ${p.otherRegistrants.join(", ")}.
      </p>`
    : ""
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Demande bien reçue</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre demande d'adhésion à ${p.associationName} via « ${p.formTitle} »
      a bien été reçue. Elle est en attente de validation par un responsable de l'association —
      vous serez prévenu(e) par email dès qu'elle sera validée.
    </p>
    ${groupSentence}`
  return {
    to:       p.email,
    subject:  `Votre demande d'adhésion à ${p.associationName} est en attente de validation`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent when a manager fills the public adhésion form on someone's behalf (mode admin —
// see membership-form-public-form.tsx / admin-registration/route.ts): no account exists
// yet, the person only has to pay through the tokenized public link. Portal access and its
// credentials email only come once the payment settles (see the Stripe webhook's
// cotisationId branch), which is why, unlike membershipWelcomeEmail, there is no login
// link or password talk here.
export function membershipPaymentLinkEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  formTitle:       string
  amount:          number
  year:            number
  payUrl:          string
  branding?:       EmailBranding
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Finalisez votre adhésion à ${p.associationName}</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>${p.associationName} vous a inscrit(e) via « ${p.formTitle} ».
      Il ne reste qu'à régler votre cotisation ${p.year} pour devenir adhérent(e) — en ligne,
      en quelques clics, sans créer de compte.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Montant à régler</span>
        <span style="font-size:20px;font-weight:700;">${amountStr}</span>
      </td></tr>
    </table>
    ${btn("Régler ma cotisation", p.payUrl)}
    <p style="margin:0;font-size:13px;color:#71717a;">Une fois le paiement effectué, vous recevrez vos identifiants d'accès à l'espace membre par email.</p>`
  return {
    to:       p.email,
    subject:  `Finalisez votre adhésion à ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// One-off "complete your adhésion" link (src/app/[slug]/complete-adhesion/[token]) for a
// member who already self-registered via the portal but was never actually billed — unlike
// membershipPaymentLinkEmail above, this person already has a portal account/password, so
// there is no "you'll get your login once you pay" line, and the link leads to a small form
// (profile fields + tarif choice) before payment, not straight to checkout.
export function adhesionCompletionInviteEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  completeUrl:     string
  branding?:       EmailBranding
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Complétez votre adhésion à ${p.associationName}</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Il manque encore quelques informations et le règlement de
      votre cotisation pour finaliser votre adhésion à ${p.associationName}. Cela ne prend
      que quelques minutes — vos identifiants de connexion restent les mêmes.
    </p>
    ${btn("Compléter mon adhésion", p.completeUrl)}`
  return {
    to:       p.email,
    subject:  `Complétez votre adhésion à ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Confirmation once the completion above has been paid (sent by the webhook handler,
// src/lib/webhook/adhesion-completion.ts) — deliberately not membershipWelcomeEmail: that one
// assumes a brand-new account and talks about login credentials, which this person already has.
export function adhesionCompletionConfirmationEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  amount:          number
  branding?:       EmailBranding
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Merci, votre adhésion est finalisée</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre cotisation de ${amountStr} a bien été réglée. Votre
      adhésion à ${p.associationName} est désormais complète — aucune autre action n'est
      nécessaire.
    </p>`
  return {
    to:       p.email,
    subject:  `Votre adhésion à ${p.associationName} est finalisée`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent to MembershipForm.adminNotificationEmail (opt-in, per formulaire — see
// notifyMembershipSignup) each time someone joins through that specific form. Distinct from
// the in-app Notification every ADMIN/PRESIDENT/TRESORIER already gets regardless of this
// field: this is for a staff member who wants a real email the moment it happens, without
// having to be logged in or watching the notification bell.
export function membershipSignupAdminNotificationEmail(p: {
  email:           string
  associationName: string
  formTitle:       string
  memberNames:     string[] // 1 for a single registrant, N for a group submission
  amount:          number
  dashboardUrl:    string
  branding?:       EmailBranding
  // Set when this signup requires manual validation (MembershipForm.validationMode ===
  // "REQUEST") before it becomes a real Membre — see notifyMembershipSignup. Swaps the
  // wording from "joined" to "is waiting for your review" so this reads as an action item
  // rather than a done deal.
  pendingValidation?: boolean
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const namesStr  = p.memberNames.join(", ")
  const isGroup   = p.memberNames.length > 1
  const heading    = p.pendingValidation
    ? (isGroup ? "Demande d'inscription groupée à valider" : "Demande d'adhésion à valider")
    : (isGroup ? "Nouvelle inscription groupée" : "Nouvelle adhésion")
  const bodySentence = p.pendingValidation
    ? `${escapeHtml(namesStr)} ${isGroup ? "souhaitent rejoindre" : "souhaite rejoindre"} <strong>${escapeHtml(p.associationName)}</strong>
       via le formulaire « ${escapeHtml(p.formTitle)} » et ${isGroup ? "attendent" : "attend"} votre validation.`
    : `${escapeHtml(namesStr)} ${isGroup ? "ont rejoint" : "a rejoint"} <strong>${escapeHtml(p.associationName)}</strong>
       via le formulaire « ${escapeHtml(p.formTitle)} ».`
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">${heading}</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      ${bodySentence}
    </p>
    ${p.amount > 0 ? `<table cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Montant</span>
        <span style="font-size:20px;font-weight:700;">${amountStr}</span>
      </td></tr>
    </table>` : ""}
    ${btn(p.pendingValidation ? "Valider la demande" : "Voir les membres", p.dashboardUrl)}`
  return {
    to:       p.email,
    subject:  p.pendingValidation
      ? `Demande d'adhésion à valider · ${p.formTitle}`
      : (isGroup ? `Nouvelle inscription groupée · ${p.formTitle}` : `Nouvelle adhésion · ${p.formTitle}`),
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent to Evenement.adminNotificationEmail (opt-in, per événement — see
// notifyEventRegistration) each time someone registers for that event. Distinct from the
// in-app Notification every ADMIN/PRESIDENT/TRESORIER already gets regardless of this field:
// this is for whoever runs the event and wants a real email the moment a seat goes, without
// having to be logged in or watching the notification bell.
export function evenementRegistrationAdminNotificationEmail(p: {
  email:           string
  associationName: string
  eventTitle:      string
  eventDate:       Date
  attendeeNames:   string[] // 1 for a single seat, N for a group order
  amount:          number   // 0 for a free registration — the block below is then skipped
  dashboardUrl:    string
  branding?:       EmailBranding
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const namesStr  = p.attendeeNames.join(", ")
  const isGroup   = p.attendeeNames.length > 1
  const dateStr   = p.eventDate.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" })
  // "Billet vendu" only when money actually changed hands — a free RSVP that announced
  // itself as a sale would be worse than no notification at all.
  const heading = p.amount > 0
    ? (isGroup ? "Billets vendus" : "Billet vendu")
    : (isGroup ? "Nouvelles inscriptions" : "Nouvelle inscription")
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">${heading}</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      ${escapeHtml(namesStr)} ${isGroup ? "se sont inscrits" : "s'est inscrit(e)"} à
      <strong>${escapeHtml(p.eventTitle)}</strong> — ${escapeHtml(dateStr)}.
    </p>
    ${p.amount > 0 ? `<table cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Montant</span>
        <span style="font-size:20px;font-weight:700;">${amountStr}</span>
      </td></tr>
    </table>` : ""}
    ${btn("Voir les inscrits", p.dashboardUrl)}`
  return {
    to:       p.email,
    subject:  `${heading} · ${p.eventTitle}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function evenementReviewAdminNotificationEmail(p: {
  email:           string
  associationName: string
  eventTitle:      string
  eventDate:       Date
  reviewerName:    string
  rating:          number
  comment?:        string | null
  dashboardUrl:    string
  branding?:       EmailBranding
}) {
  const dateStr = p.eventDate.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric" })
  const stars    = "★".repeat(p.rating) + "☆".repeat(5 - p.rating)
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Nouvel avis</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      ${escapeHtml(p.reviewerName)} a laissé un avis sur
      <strong>${escapeHtml(p.eventTitle)}</strong> — ${escapeHtml(dateStr)}.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px 24px;width:100%;box-sizing:border-box;">
      <tr><td>
        <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">Note</span>
        <span style="font-size:20px;font-weight:700;letter-spacing:2px;color:#f59e0b;">${stars}</span>
        ${p.comment ? `<p style="margin:12px 0 0;font-size:14px;line-height:1.6;color:#3f3f46;">${escapeHtml(p.comment)}</p>` : ""}
      </td></tr>
    </table>
    ${btn("Voir les avis", p.dashboardUrl)}`
  return {
    to:       p.email,
    subject:  `Nouvel avis · ${p.eventTitle}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function cotisationSubscriptionPaymentFailedEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  amount:          number
  nextAttemptAt:   Date | null
  cancelUrl:       string
  branding?:       EmailBranding
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const nextAttemptStr = p.nextAttemptAt
    ? p.nextAttemptAt.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })
    : null
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Le prélèvement de votre cotisation n'a pas abouti</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Le prélèvement de <strong>${amountStr}</strong> pour votre cotisation à
      <strong>${p.associationName}</strong> n'a pas pu être effectué.<br>
      ${nextAttemptStr
        ? `Un nouvel essai automatique aura lieu le <strong>${nextAttemptStr}</strong> — vérifiez que votre moyen de paiement est à jour.`
        : "Vérifiez que votre moyen de paiement est à jour."}
    </p>
    ${btn("Gérer mon adhésion", p.cancelUrl)}`
  return {
    to:       p.email,
    subject:  `Échec de prélèvement — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent alongside cotisationSubscriptionPaymentFailedEmail to every director (ADMIN/
// PRESIDENT/TRESORIER) — the member-facing email alone leaves the association finding out
// only once the member happens to mention it, or not at all.
export function cotisationSubscriptionPaymentFailedAdminEmail(p: {
  email:           string
  associationName: string
  memberName:      string
  amount:          number
  dashboardUrl:    string
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Échec de prélèvement d'une cotisation</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Le prélèvement automatique de <strong>${amountStr}</strong> pour la cotisation de
      <strong>${p.memberName}</strong> n'a pas pu être effectué. Le membre a été prévenu et
      Stripe va retenter automatiquement.
    </p>
    ${btn("Voir les membres", p.dashboardUrl)}`
  return {
    to:       p.email,
    subject:  `Échec de prélèvement — ${p.memberName}`,
    html:    layout(APP_NAME, content),
  }
}

// Mirrors cotisationSubscriptionPaymentFailedEmail exactly, for a "payer en plusieurs fois"
// installment charge instead of a genuine yearly renewal — see CotisationInstallmentPlan.
export function membershipInstallmentPaymentFailedEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  amount:          number
  installmentNumber: number
  installmentsCount: number
  nextAttemptAt:   Date | null
  cancelUrl:       string
  branding?:       EmailBranding
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const nextAttemptStr = p.nextAttemptAt
    ? p.nextAttemptAt.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })
    : null
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Le prélèvement de votre mensualité n'a pas abouti</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Le prélèvement de <strong>${amountStr}</strong>
      (mensualité ${p.installmentNumber}/${p.installmentsCount}) pour votre adhésion à
      <strong>${p.associationName}</strong> n'a pas pu être effectué.<br>
      ${nextAttemptStr
        ? `Un nouvel essai automatique aura lieu le <strong>${nextAttemptStr}</strong> — vérifiez que votre moyen de paiement est à jour.`
        : "Vérifiez que votre moyen de paiement est à jour."}
    </p>
    ${btn("Gérer mon paiement en plusieurs fois", p.cancelUrl)}`
  return {
    to:       p.email,
    subject:  `Échec de prélèvement — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent alongside membershipInstallmentPaymentFailedEmail to every director, same reasoning as
// cotisationSubscriptionPaymentFailedAdminEmail.
export function membershipInstallmentPaymentFailedAdminEmail(p: {
  email:           string
  associationName: string
  memberName:      string
  amount:          number
  installmentNumber: number
  installmentsCount: number
  dashboardUrl:    string
}) {
  const amountStr = p.amount.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Échec de prélèvement d'une mensualité</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Le prélèvement automatique de <strong>${amountStr}</strong> (mensualité
      ${p.installmentNumber}/${p.installmentsCount}) pour l'adhésion de
      <strong>${p.memberName}</strong> n'a pas pu être effectué. Le membre a été prévenu et
      Stripe va retenter automatiquement.
    </p>
    ${btn("Voir les membres", p.dashboardUrl)}`
  return {
    to:       p.email,
    subject:  `Échec de prélèvement — ${p.memberName}`,
    html:    layout(APP_NAME, content),
  }
}

export function boutiqueConfirmationEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  totalAmount:     number
  paidAt:          Date
  items:           { name: string; quantity: number; unitPrice: number }[]
  portalUrl:       string
  branding?:       EmailBranding
}) {
  const totalStr = (p.totalAmount / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
  const dateStr  = p.paidAt.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })

  const rows = p.items.map(i => {
    const unitStr = (i.unitPrice / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
    return `<tr>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;">${i.name}</td>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;text-align:center;">${i.quantity}</td>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;text-align:right;">${unitStr}</td>
    </tr>`
  }).join("")

  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Commande confirmée !</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre commande auprès de <strong>${p.associationName}</strong> a bien été enregistrée.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;width:100%;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:16px 20px;box-sizing:border-box;">
      <thead>
        <tr>
          <th style="text-align:left;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Article</th>
          <th style="text-align:center;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Qté</th>
          <th style="text-align:right;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Prix</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr>
          <td colspan="2" style="padding-top:12px;font-size:14px;font-weight:700;">Total</td>
          <td style="padding-top:12px;font-size:16px;font-weight:700;text-align:right;">${totalStr}</td>
        </tr>
      </tfoot>
    </table>
    <p style="margin:0 0 8px;font-size:13px;color:#71717a;">Payé le ${dateStr}. Conservez cet email comme confirmation.</p>
    ${btn("Voir mes commandes", p.portalUrl)}`

  return {
    to:       p.email,
    subject:  `Confirmation de commande — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent to the buyer after an admin refunds/cancels a paid boutique order, in full or in
// part — see /api/boutique/commandes/[id]/refund. `items` lists only what was actually
// refunded (quantities returned), not the order's remaining contents.
export function boutiqueRefundEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  refundedAmount:  number // cents
  fullyCancelled:  boolean
  items:           { name: string; quantity: number; unitPrice: number }[]
  branding?:       EmailBranding
}) {
  const amountStr = (p.refundedAmount / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })

  const rows = p.items.map(i => {
    const unitStr = (i.unitPrice / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
    return `<tr>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;">${i.name}</td>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;text-align:center;">${i.quantity}</td>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;text-align:right;">${unitStr}</td>
    </tr>`
  }).join("")

  const intro = p.fullyCancelled
    ? `Votre commande auprès de <strong>${p.associationName}</strong> a été annulée et remboursée.`
    : `Une partie de votre commande auprès de <strong>${p.associationName}</strong> a été remboursée.`

  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">${p.fullyCancelled ? "Commande annulée" : "Remboursement partiel"}</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>${intro}
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;width:100%;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:16px 20px;box-sizing:border-box;">
      <thead>
        <tr>
          <th style="text-align:left;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Article remboursé</th>
          <th style="text-align:center;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Qté</th>
          <th style="text-align:right;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Prix</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr>
          <td colspan="2" style="padding-top:12px;font-size:14px;font-weight:700;">Total remboursé</td>
          <td style="padding-top:12px;font-size:16px;font-weight:700;text-align:right;">${amountStr}</td>
        </tr>
      </tfoot>
    </table>
    <p style="margin:0;font-size:13px;color:#71717a;">Si le paiement a été réglé par carte, comptez quelques jours ouvrés pour que le remboursement apparaisse sur votre compte.</p>`

  return {
    to:       p.email,
    subject:  `${p.fullyCancelled ? "Commande annulée" : "Remboursement"} — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent to the buyer when a storefront order is placed with "pay on pickup" (MANUAL) —
// unlike boutiqueConfirmationEmail, nothing has been paid yet, so this only confirms the
// order was recorded and points to the tracking page instead of a paid receipt.
export function boutiquePendingOrderEmail(p: {
  firstName:       string
  email:           string
  associationName: string
  totalAmount:     number
  items:           { name: string; quantity: number; unitPrice: number }[]
  trackingUrl:     string
  branding?:       EmailBranding
}) {
  const totalStr = (p.totalAmount / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })

  const rows = p.items.map(i => {
    const unitStr = (i.unitPrice / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
    return `<tr>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;">${i.name}</td>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;text-align:center;">${i.quantity}</td>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;text-align:right;">${unitStr}</td>
    </tr>`
  }).join("")

  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Commande enregistrée !</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${p.firstName},<br><br>Votre commande auprès de <strong>${p.associationName}</strong> a bien été enregistrée.
      Le paiement s'effectue au retrait — l'administration vous contactera pour finaliser.
    </p>
    <table cellpadding="0" cellspacing="0" style="margin:0 0 24px;width:100%;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:16px 20px;box-sizing:border-box;">
      <thead>
        <tr>
          <th style="text-align:left;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Article</th>
          <th style="text-align:center;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Qté</th>
          <th style="text-align:right;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Prix</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr>
          <td colspan="2" style="padding-top:12px;font-size:14px;font-weight:700;">Total</td>
          <td style="padding-top:12px;font-size:16px;font-weight:700;text-align:right;">${totalStr}</td>
        </tr>
      </tfoot>
    </table>
    ${btn("Suivre ma commande", p.trackingUrl)}`

  return {
    to:       p.email,
    subject:  `Commande enregistrée — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function boutiqueNewOrderAdminEmail(p: {
  email:           string
  associationName: string
  buyerLabel:      string
  totalAmount:     number
  dashboardUrl:    string
  // Optional for backward compatibility with older call sites that only had buyer+total —
  // when omitted, the items table and payment-status line are simply skipped.
  items?:               { name: string; quantity: number; unitPrice: number }[]
  paymentStatusLabel?:  string
  branding?:            EmailBranding
}) {
  const totalStr = (p.totalAmount / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })

  const rows = p.items?.length ? p.items.map(i => {
    const unitStr = (i.unitPrice / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })
    return `<tr>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;">${escapeHtml(i.name)}</td>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;text-align:center;">${i.quantity}</td>
      <td style="padding:8px 0;font-size:14px;border-bottom:1px solid #f0f0f0;text-align:right;">${unitStr}</td>
    </tr>`
  }).join("") : ""

  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Nouvelle vente boutique</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      <strong>${escapeHtml(p.buyerLabel)}</strong> vient de passer une commande de <strong>${totalStr}</strong>
      sur la boutique de <strong>${escapeHtml(p.associationName)}</strong>${p.paymentStatusLabel ? ` — <strong>${escapeHtml(p.paymentStatusLabel)}</strong>` : ""}.
    </p>
    ${rows ? `<table cellpadding="0" cellspacing="0" style="margin:0 0 24px;width:100%;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:16px 20px;box-sizing:border-box;">
      <thead>
        <tr>
          <th style="text-align:left;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Article</th>
          <th style="text-align:center;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Qté</th>
          <th style="text-align:right;font-size:12px;color:#6b7280;font-weight:600;padding-bottom:8px;">Prix</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>` : ""}
    ${btn("Voir la commande", p.dashboardUrl)}`
  return {
    to:       p.email,
    subject:  `Nouvelle vente boutique — ${totalStr}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent to SUPPORT_TEAM_EMAIL whenever an association creates or replies to a support ticket
// (see src/lib/support-tickets.ts). Branded as the platform (APP_NAME), not the association —
// this is an internal ops notification, not something sent on the association's behalf.
// subject/body/authorName/associationName are all admin-typed free text, escaped before
// interpolation (unlike some older templates in this file — see boutiqueNewOrderAdminEmail —
// this one takes no chances with it).
export function supportTicketStaffEmail(p: {
  to:              string
  associationName: string
  authorName:      string
  subject:         string
  body:            string
  ticketUrl:       string
  // Whether this message opened the ticket vs. was added to an existing one — the subject
  // line stays identical either way (deliberately, so a client threads them together), but
  // the body copy needs to say which one this is or "reply" reads as "brand-new" at a glance.
  isNewTicket:     boolean
}) {
  const heading = p.isNewTicket ? "Nouvelle demande support" : "Nouvelle réponse sur une demande support"
  const intro   = p.isNewTicket
    ? `<strong>${escapeHtml(p.authorName)}</strong> (${escapeHtml(p.associationName)}) a ouvert une nouvelle demande — objet : <strong>${escapeHtml(p.subject)}</strong>`
    : `<strong>${escapeHtml(p.authorName)}</strong> (${escapeHtml(p.associationName)}) a répondu sur la demande <strong>${escapeHtml(p.subject)}</strong> :`
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">${heading}</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3f3f46;">${intro}</p>
    <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 24px;border-left:3px solid #e4e4e7;">
      <tr><td style="padding:4px 0 4px 16px;font-size:14px;line-height:1.6;color:#18181b;white-space:pre-wrap;">${escapeHtml(p.body)}</td></tr>
    </table>
    ${btn("Répondre", p.ticketUrl)}`
  return {
    to:      p.to,
    subject: `[Support] ${p.associationName} — ${p.subject}`,
    html:    layout(APP_NAME, content),
  }
}

// Sent to the ticket's author when the platform team replies (src/lib/support-tickets.ts).
// Same "platform-branded, not association-branded" reasoning as supportTicketStaffEmail — the
// reply is from Adhera's own team, not from the association itself.
export function supportTicketReplyEmail(p: {
  to:           string
  name:         string
  subject:      string
  body:         string
  dashboardUrl: string
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Nouvelle réponse à votre demande</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Bonjour ${escapeHtml(p.name)},<br><br>L'équipe ${APP_NAME} a répondu à votre demande <strong>${escapeHtml(p.subject)}</strong> :
    </p>
    <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 24px;border-left:3px solid #e4e4e7;">
      <tr><td style="padding:4px 0 4px 16px;font-size:14px;line-height:1.6;color:#18181b;white-space:pre-wrap;">${escapeHtml(p.body)}</td></tr>
    </table>
    ${btn("Voir la conversation", p.dashboardUrl)}`
  return {
    to:      p.to,
    subject: `Réponse à votre demande — ${p.subject}`,
    html:    layout(APP_NAME, content),
  }
}

// Sent to SUPPORT_TEAM_EMAIL whenever a new association self-registers and its free trial
// starts (POST /api/register) — not sent for a custom-pricing offer signup, which activates
// a paid plan instead of a trial. Platform-branded, not association-branded — this is an
// internal ops notification. Subject/body wording follows FORM-124 (requested in Portuguese).
export function newTrialSignupStaffEmail(p: {
  to:              string
  associationName: string
  signupName:      string
  signupEmail:     string
  signupAt:        Date
}) {
  const dateStr = p.signupAt.toLocaleDateString("pt-BR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })
  const timeStr = p.signupAt.toLocaleTimeString("pt-BR", { timeZone: APP_TIME_ZONE, hour: "2-digit", minute: "2-digit" })
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Novo teste do Formwise</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Uma nova associação acaba de se cadastrar e iniciar o período de teste gratuito.
    </p>
    <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 8px;font-size:14px;line-height:1.8;color:#18181b;">
      <tr><td style="color:#71717a;padding-right:12px;white-space:nowrap;vertical-align:top;">Associação</td><td><strong>${escapeHtml(p.associationName)}</strong></td></tr>
      <tr><td style="color:#71717a;padding-right:12px;white-space:nowrap;vertical-align:top;">Responsável</td><td>${escapeHtml(p.signupName)}</td></tr>
      <tr><td style="color:#71717a;padding-right:12px;white-space:nowrap;vertical-align:top;">E-mail</td><td>${escapeHtml(p.signupEmail)}</td></tr>
      <tr><td style="color:#71717a;padding-right:12px;white-space:nowrap;vertical-align:top;">Data</td><td>${dateStr} às ${timeStr}</td></tr>
    </table>`
  return {
    to:      p.to,
    subject: `Novo teste do Formwise – ${p.associationName}`,
    html:    layout(APP_NAME, content),
  }
}

// Sent to SUPPORT_TEAM_EMAIL by the membre-control-alert-sweep cron (src/lib/membre-
// control-alerts.ts) whenever the sweep raises at least one new alert — one digest per
// run, never one email per member, since a single outage can raise dozens at once.
// Platform-branded, not association-branded: this is an internal ops notification, not
// something sent on any one association's behalf, and it spans several associations at
// once. Member/association names are admin-entered data, always escaped.
// Gmail clips messages past ~102KB into a "view entire message" fold — a large bulk import
// (AssoConnect migration, etc.) can raise dozens or hundreds of alerts in one sweep run, and
// an unbounded row list would blow past that. Cap the table and point at the backoffice for
// the rest instead of shipping a digest nobody can actually read.
const MAX_EMAIL_ROWS = 30

export function membreControlAlertStaffEmail(p: {
  to:           string
  alerts:       { membreName: string; associationName: string; createdAt: Date }[]
  dashboardUrl: string
}) {
  const shown     = p.alerts.slice(0, MAX_EMAIL_ROWS)
  const remaining = p.alerts.length - shown.length
  const rows = shown.map(a => `
    <tr>
      <td style="padding:8px 12px;border-bottom:1px solid #e4e4e7;font-size:14px;color:#18181b;">${escapeHtml(a.membreName)}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #e4e4e7;font-size:14px;color:#3f3f46;">${escapeHtml(a.associationName)}</td>
      <td style="padding:8px 12px;border-bottom:1px solid #e4e4e7;font-size:14px;color:#3f3f46;">${a.createdAt.toLocaleDateString("fr-FR", { timeZone: APP_TIME_ZONE, day: "numeric", month: "long", year: "numeric" })}</td>
    </tr>`).join("")
  const moreRow = remaining > 0 ? `
    <tr>
      <td colspan="3" style="padding:8px 12px;font-size:13px;font-style:italic;color:#71717a;">+ ${remaining} de plus — voir la liste complète dans le backoffice</td>
    </tr>` : ""
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Contrôle adhésion — ${p.alerts.length} membre(s) sans cotisation</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Ces membres sont actifs depuis plus de 30 minutes sans aucune cotisation liée. Vérifiez s'il s'agit d'un cas normal ou d'un problème à corriger.
    </p>
    <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 24px;border-collapse:collapse;">
      <tr>
        <th style="padding:8px 12px;text-align:left;font-size:12px;text-transform:uppercase;color:#71717a;border-bottom:1px solid #e4e4e7;">Membre</th>
        <th style="padding:8px 12px;text-align:left;font-size:12px;text-transform:uppercase;color:#71717a;border-bottom:1px solid #e4e4e7;">Association</th>
        <th style="padding:8px 12px;text-align:left;font-size:12px;text-transform:uppercase;color:#71717a;border-bottom:1px solid #e4e4e7;">Créé le</th>
      </tr>
      ${rows}
      ${moreRow}
    </table>
    ${btn("Voir dans le backoffice", p.dashboardUrl)}`
  return {
    to:      p.to,
    subject: `Contrôle adhésion — ${p.alerts.length} membre(s) sans cotisation`,
    html:    layout(APP_NAME, content),
  }
}

// Sent to SUPPORT_TEAM_EMAIL from the "Contactar o suporte" dialog on the auth pages
// (login/register/forgot-password/reset-password) — an anonymous visitor, not yet an
// authenticated account, so unlike supportTicketStaffEmail this has no association/ticket
// to link back to. The "Répondre" button opens a mailto: to the visitor's own address
// (their only identifier here) rather than a dashboard URL.
export function contactSupportEmail(p: {
  to:      string
  name:    string
  email:   string
  message: string
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Nouveau message de contact</h2>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3f3f46;">
      <strong>${escapeHtml(p.name)}</strong> (${escapeHtml(p.email)}) a envoyé un message depuis le formulaire de contact :
    </p>
    <table cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 24px;border-left:3px solid #e4e4e7;">
      <tr><td style="padding:4px 0 4px 16px;font-size:14px;line-height:1.6;color:#18181b;white-space:pre-wrap;">${escapeHtml(p.message)}</td></tr>
    </table>
    ${btn("Répondre", `mailto:${encodeURIComponent(p.email)}`)}`
  return {
    to:      p.to,
    subject: `[Contact] ${p.name}`,
    html:    layout(APP_NAME, content),
  }
}

// ─── RGPD erasure (security audit H6, step 4) ──────────────────────────────────
// Sent to the Membre who is the subject of an ErasureRequest, at each stage of its
// lifecycle — mirrors the sibling asr-temp implementation's 3 data-subject emails. There is
// no separate "a request was submitted" email for the admin-initiated path here unlike
// asr-temp: when an association admin registers the request directly (POST
// /api/erasure-requests), they already know it exists. The portal self-service path (POST
// /api/portal/erasure-request) reuses this same erasureRequestReceivedEmail below instead of
// a dedicated template — its wording already fits a member-initiated request.

export function erasureRequestReceivedEmail(p: {
  to:              string
  associationName: string
  branding?:       EmailBranding
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Demande de suppression reçue</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Nous avons bien enregistré votre demande de suppression de vos données personnelles
      auprès de ${escapeHtml(p.associationName)}, conformément à l'article 17 du RGPD.
      Elle sera traitée dans les prochains jours.
    </p>
    <p style="margin:0;font-size:13px;color:#71717a;">
      Si vous n'êtes pas à l'origine de cette demande, contactez ${escapeHtml(p.associationName)} dès que possible.
    </p>`
  return {
    to:       p.to,
    subject:  `Demande de suppression reçue — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function erasureRequestHeldEmail(p: {
  to:              string
  associationName: string
  branding?:       EmailBranding
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Votre demande de suppression est mise en attente</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Le traitement de votre demande de suppression auprès de ${escapeHtml(p.associationName)}
      est temporairement suspendu. Conformément à l'article 17(3) du RGPD, la suppression
      peut être retardée lorsque les données doivent encore être conservées, par exemple pour
      répondre à une obligation légale.
    </p>
    <p style="margin:0;font-size:13px;color:#71717a;">
      ${escapeHtml(p.associationName)} reviendra vers vous une fois la situation clarifiée.
    </p>`
  return {
    to:       p.to,
    subject:  `Votre demande de suppression est mise en attente — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function erasureRequestCompletedEmail(p: {
  to:              string
  associationName: string
  branding?:       EmailBranding
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Suppression effectuée</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      Votre demande de suppression de données personnelles auprès de ${escapeHtml(p.associationName)}
      a été traitée. Vos informations personnelles ont été anonymisées ou supprimées de nos
      systèmes actifs.
    </p>
    <p style="margin:0;font-size:13px;color:#71717a;">
      Certaines données transactionnelles peuvent être conservées séparément lorsque la loi
      l'exige (obligations comptables ou fiscales, par exemple). Aucune autre action n'est
      requise de votre part.
    </p>`
  return {
    to:       p.to,
    subject:  `Confirmation de suppression de vos données — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

export function erasureRequestCancelledEmail(p: {
  to:              string
  associationName: string
  branding?:       EmailBranding
}) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Demande de suppression annulée</h2>
    <p style="margin:0;font-size:15px;line-height:1.6;color:#3f3f46;">
      Votre demande de suppression de données personnelles auprès de ${escapeHtml(p.associationName)}
      a été annulée. Vos données n'ont pas été modifiées.
    </p>`
  return {
    to:       p.to,
    subject:  `Demande de suppression annulée — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Sent to every OTHER administrator of the association at each stage of an ErasureRequest's
// lifecycle (security audit H6) — the admin who performed the action already knows; this is
// for the rest of the team, since an irreversible action can otherwise move forward with only
// one person aware it's queued. One parameterized template rather than five near-duplicates,
// same reasoning as membershipSignupAdminNotificationEmail's pendingValidation switch.
export function erasureRequestAdminNotificationEmail(p: {
  to:              string
  associationName: string
  membreName:      string
  event:           "created" | "review_requested" | "retention_triggered" | "approved" | "held" | "released" | "cancelled" | "completed"
  heldReason?:     string | null
  dashboardUrl:    string
  branding?:       EmailBranding
}) {
  const name = escapeHtml(p.membreName)
  const { heading, body } = (() => {
    switch (p.event) {
      case "created":
        return { heading: "Demande de suppression enregistrée", body: `Une demande de suppression RGPD (article 17) a été enregistrée pour <strong>${name}</strong>. Sans mise en attente, elle sera traitée automatiquement lors du prochain passage nocturne.` }
      case "review_requested":
        return { heading: "Nouvelle demande de suppression (auto-déclarée)", body: `<strong>${name}</strong> a demandé la suppression de ses données personnelles depuis son espace membre. Cette demande doit être validée par un administrateur avant d'être traitée.` }
      case "retention_triggered":
        return { heading: "Membre inactif depuis 3 ans — examen requis", body: `<strong>${name}</strong> n'a eu aucune activité depuis plus de 3 ans après la fin de son adhésion, conformément à notre politique de conservation des données. Un examen est requis avant tout traitement : validez si l'effacement peut avoir lieu, ou mettez la demande en attente si une raison justifie de conserver ces données plus longtemps.` }
      case "approved":
        return { heading: "Demande de suppression validée", body: `La demande de suppression pour <strong>${name}</strong> a été validée. Elle sera traitée lors du prochain passage nocturne.` }
      case "held":
        return { heading: "Demande de suppression mise en attente", body: `La demande de suppression pour <strong>${name}</strong> a été mise en attente${p.heldReason ? ` : <em>${escapeHtml(p.heldReason)}</em>` : "."}` }
      case "released":
        return { heading: "Attente levée sur une demande de suppression", body: `L'attente sur la demande de suppression pour <strong>${name}</strong> a été levée. Elle sera traitée lors du prochain passage nocturne.` }
      case "cancelled":
        return { heading: "Demande de suppression annulée", body: `La demande de suppression pour <strong>${name}</strong> a été annulée.` }
      case "completed":
        return { heading: "Suppression effectuée", body: `Les données personnelles de <strong>${name}</strong> ont été anonymisées, conformément à la demande de suppression enregistrée.` }
    }
  })()
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">${heading}</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">${body}</p>
    ${btn("Voir les demandes d'effacement", p.dashboardUrl)}`
  return {
    to:       p.to,
    subject:  `${heading} — ${p.associationName}`,
    fromName: p.branding?.senderName ?? p.associationName,
    html:     layout(p.associationName, content, p.branding),
  }
}

// Security audit M1 — platform-level alert (brute-force login pattern, administrator
// permission change), not tied to any one association, so no branding/fromName the way
// every other template above gets one — same convention as passwordResetEmail etc.
export function securityAlertEmail(p: { to: string; heading: string; body: string }) {
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">${p.heading}</h2>
    <p style="margin:0;font-size:15px;line-height:1.6;color:#3f3f46;">${p.body}</p>`
  return {
    to:      p.to,
    subject: `[Formwise] ${p.heading}`,
    html:    layout(APP_NAME, content),
  }
}

// Platform-level billing notification — not tied to the paying association's own
// branding, same convention as securityAlertEmail above. Fired once per confirmed
// subscription invoice (see the invoice.paid webhook case), never for the historical
// 0€ PricingOffer phase.
export function formwiseSubscriptionPaymentConfirmedEmail(p: {
  to:               string
  associationName:  string
  cycleLabel:       string
  amount:           number
  paidAt:           Date
  invoiceReference: string
}) {
  const row = (label: string, value: string) => `
    <tr><td style="padding-bottom:10px;">
      <span style="font-size:13px;color:#6b7280;display:block;margin-bottom:2px;">${label}</span>
      <span style="font-size:16px;font-weight:700;">${value}</span>
    </td></tr>`
  const content = `
    <h2 style="margin:0 0 20px;font-size:20px;font-weight:700;">Paiement d'abonnement confirmé</h2>
    <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#3f3f46;">
      L'association <strong>${escapeHtml(p.associationName)}</strong> vient de régler son abonnement Formwise.
    </p>
    <table style="width:100%;border-collapse:collapse;">
      ${row("Association", escapeHtml(p.associationName))}
      ${row("Formule", escapeHtml(p.cycleLabel))}
      ${row("Montant", `${p.amount.toFixed(2)} €`)}
      ${row("Date", p.paidAt.toLocaleDateString("fr-FR"))}
      ${row("Référence", escapeHtml(p.invoiceReference))}
      ${row("Statut", "Actif")}
    </table>`
  return {
    to:      p.to,
    subject: `[Formwise] Paiement d'abonnement confirmé — ${p.associationName}`,
    html:    layout(APP_NAME, content),
  }
}
