// Rôle des lignes du tableau B_05.01, qui réunit prestataires TIC et entreprises mères ultimes.
// Le rôle est déduit de ce qui est déclaré ailleurs dans le registre (même logique que le contrôle
// « prestataire rattaché à aucun service, sous-traitance ou filiale ») : rien n'est stocké.
import { chargerTout } from './donnees';

export const ROLES = {
  direct: { libelle: 'Prestataire direct', classes: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-200' },
  sous_traitant: { libelle: 'Sous-traitant', classes: 'bg-sky-50 text-sky-700 dark:bg-sky-900/40 dark:text-sky-200' },
  mere: { libelle: 'Mère ultime', classes: 'bg-violet-50 text-violet-700 dark:bg-violet-900/40 dark:text-violet-200' },
  aucun: { libelle: 'Non rattaché', classes: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300' },
};

export const FILTRES_ROLE = [
  ['', 'Tous'],
  ['tic', 'Prestataires TIC'],
  ['mere', 'Mères ultimes'],
  ['aucun', 'Non rattachés'],
];

/** Map id -> { roles: ['direct'|'sous_traitant'|'mere'|'aucun'], filiales: [nom…] } */
export async function chargerRolesPrestataires(annee, prestataires) {
  const [services, sousTraitance] = await Promise.all([
    chargerTout('ri_contrats_services', annee),
    chargerTout('ri_sous_traitance', annee),
  ]);
  const directs = new Set((services.data || []).map((s) => s.prestataire_id));
  // B_05.02.0030 (« Sous-traitant ») uniquement : B_05.02.0060 désigne celui qui sous-traite, pas un sous-traitant
  const sousTraitants = new Set((sousTraitance.data || []).map((t) => t.prestataire_id));
  const filiales = new Map();
  for (const p of prestataires) {
    if (p.mere_ultime_id && p.mere_ultime_id !== p.id) {
      filiales.set(p.mere_ultime_id, [...(filiales.get(p.mere_ultime_id) ?? []), p.nom_latin]);
    }
  }
  return new Map(prestataires.map((p) => {
    const roles = [];
    if (directs.has(p.id)) roles.push('direct');
    if (sousTraitants.has(p.id)) roles.push('sous_traitant');
    if (filiales.has(p.id)) roles.push('mere');
    if (!roles.length) roles.push('aucun');
    return [p.id, { roles, filiales: filiales.get(p.id) ?? [] }];
  }));
}

export function correspondAuFiltre(info, filtre) {
  if (!filtre) return true;
  const roles = info?.roles ?? [];
  if (filtre === 'tic') return roles.includes('direct') || roles.includes('sous_traitant');
  return roles.includes(filtre);
}
