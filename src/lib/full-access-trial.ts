// Essai "tout inclus" — une nouvelle association découvre 100 % de la plateforme pendant son
// essai : tous les modules et la personnalisation (logo, couleurs) sont ouverts dès
// l'inscription, puis reviennent à ce que le plan inclut à la fin de l'essai.
//
// L'ouverture est écrite directement dans les champs que toute l'app lit déjà
// (Association.modules et Association.customBrandingEnabled) plutôt que calculée à la volée :
// une centaine de routes, PDF, e-mails et pages publiques font leur propre
// parseModules()/canUseCustomBranding(), et aucune n'a besoin de connaître l'essai.
//
// Limite connue : si l'équipe Formwise active ou coupe un module depuis le backoffice pendant
// l'essai, ce réglage est remplacé par les valeurs par défaut à la fin de l'essai.

import { prisma } from "@/lib/prisma/client"
import { DEFAULT_MODULES, type AssocModules } from "@/lib/modules"
import { revalidatePublicSiteFor } from "@/lib/association/revalidate-site"

const ALL_MODULES_ENABLED = Object.fromEntries(
  Object.keys(DEFAULT_MODULES).map(moduleKey => [moduleKey, true]),
) as AssocModules

// Champs à poser à la création d'une association en essai standard (/api/register).
// Les inscriptions par lien d'offre commencent directement en ACTIVE, sans essai, et ne
// passent pas par ici.
export function fullAccessTrialFields(trialEndsAt: Date) {
  return {
    modules:               ALL_MODULES_ENABLED,
    customBrandingEnabled: true,
    fullAccessTrialEndsAt: trialEndsAt,
  }
}

// Referme l'essai "tout inclus" : modules et personnalisation reviennent exactement à ce
// qu'une association a sans essai (DEFAULT_MODULES, et customBrandingEnabled null → la règle
// du plan, Pro seulement). Ne touche que les associations encore marquées, donc sans effet
// sur les anciennes associations ni sur un second appel. Les données créées pendant l'essai
// (boutique, logo, factures...) restent en base ; elles sont seulement masquées si le plan
// ne les inclut pas.
export async function endFullAccessTrial(associationId: string): Promise<boolean> {
  const { count } = await prisma.association.updateMany({
    where: { id: associationId, fullAccessTrialEndsAt: { not: null } },
    data:  { modules: DEFAULT_MODULES, customBrandingEnabled: null, fullAccessTrialEndsAt: null },
  })
  // Le module "site" décide si /[slug] s'affiche : on vide son cache comme le fait le
  // backoffice après un changement de modules.
  if (count > 0) await revalidatePublicSiteFor(associationId)
  return count > 0
}
