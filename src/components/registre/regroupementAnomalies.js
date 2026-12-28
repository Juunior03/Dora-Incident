// Regroupement des anomalies par ligne du registre : un contrat, un service contracté, un prestataire…
// qui a plusieurs anomalies n'en présente qu'une, de la gravité la plus forte, qui les liste toutes.
// Les contrôles eux-mêmes (ri_anomalies) ne changent pas : seul l'affichage et le décompte sont regroupés.
import { supabase } from '../../supabaseClient';
import { SECTIONS } from './registreConfig';

export const ORDRE_GRAVITE = { bloquant: 1, avertissement: 2, information: 3 };
const TITRES = Object.fromEntries(SECTIONS.map((s) => [s.key, s.title]));
// Nature de la ligne concernée, au singulier
const NATURE = {
  entites: 'Entité', succursales: 'Succursale', prestataires: 'Prestataire TIC', fonctions: 'Fonction',
  contrats: 'Contrat', sous_traitance: 'Sous-traitance', evaluations: 'Évaluation', intragroupe: 'Accord intra-groupe',
  signataires_reception: 'Signataires (réception)', signataires_fourniture: 'Signataires (fourniture intra-groupe)',
};
// Anomalies qui portent sur un contrat entier (référence = numéro du contrat), quel que soit le tableau
const MODELES_CONTRAT = new Set(['B_02.01', 'B_02.02', 'B_03.01', 'B_03.03']);
const TAILLE_PAGE = 1000;

/** Toutes les anomalies d'un registre, par pages (l'API renvoie au plus 1 000 lignes par requête) */
export async function chargerToutesAnomalies(annee, { attente = false } = {}) {
  let toutes = [];
  for (let debut = 0; ; debut += TAILLE_PAGE) {
    let requete = supabase.rpc('ri_anomalies', { p_annee: annee });
    requete = attente ? requete.not('rejet_id', 'is', null) : requete.is('rejet_id', null);
    const { data, error } = await requete
      .order('gravite').order('modele').order('section').order('reference').order('colonne').order('message')
      .range(debut, debut + TAILLE_PAGE - 1);
    if (error) return { data: null, error };
    toutes = toutes.concat(data || []);
    if (!data || data.length < TAILLE_PAGE) return { data: toutes, error: null };
  }
}

/** Objet du registre visé par une anomalie : la clé de regroupement */
export function objetAnomalie(a) {
  const parts = a.reference ? a.reference.split(' / ') : [];
  if (a.section === 'teneur') return { cle: 'teneur', type: TITRES.teneur };
  if (a.section === 'services' && parts.length >= 3) {
    // « contrat / prestataire / fonction / type » ou « contrat / prestataire / type » : même service
    return { cle: `service|${parts[0]}|${parts[1]}|${parts.at(-1)}`, type: 'Service contracté' };
  }
  if (a.reference && parts.length === 1 && MODELES_CONTRAT.has(a.modele)) {
    return { cle: `contrat|${a.reference}`, type: 'Contrat' };
  }
  const reference = a.reference ?? `*${a.modele}`;
  return { cle: `${a.section ?? a.modele}|${reference}`, type: NATURE[a.section] ?? TITRES[a.section] ?? a.modele };
}

// Ordre des chaînes identique au tri par défaut de JavaScript (unités de code UTF-16)
function comparerTextes(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Regroupe les anomalies par ligne ; chaque groupe prend la gravité la plus forte de ses anomalies */
export function regrouperAnomalies(anomalies) {
  const groupes = new Map();
  for (const a of anomalies) {
    const { cle, type } = objetAnomalie(a);
    if (!groupes.has(cle)) groupes.set(cle, { cle, type, anomalies: [] });
    groupes.get(cle).anomalies.push(a);
  }
  return [...groupes.values()].map((g) => {
    const liste = [...g.anomalies].sort((x, y) => ORDRE_GRAVITE[x.gravite] - ORDRE_GRAVITE[y.gravite]);
    // Tableau ouvert par « Aller au tableau » : celui du contrat s'il est concerné, sinon celui de
    // l'anomalie la plus grave ; les anomalies de ce tableau sont signalées ensemble dans le formulaire
    const principale = liste.find((a) => a.section === 'contrats' && g.cle.startsWith('contrat|')) ?? liste[0];
    const memeTableau = liste.filter((a) => a.section === principale.section && a.modele === principale.modele);
    const colonnes = [...new Set(memeTableau.flatMap((a) => (a.colonne ? a.colonne.split(',') : [])))].sort(comparerTextes);
    const reference = memeTableau.find((a) => a.reference?.split(' / ').length === 3)?.reference ?? principale.reference;
    return {
      ...g,
      anomalies: liste,
      gravite: liste[0].gravite,
      reference: liste.find((a) => a.reference)?.reference ?? null,
      navigation: principale.section ? {
        ...principale,
        reference,
        colonne: colonnes.length ? colonnes.join(',') : principale.colonne,
        details: memeTableau.length > 1 ? memeTableau : undefined,
      } : null,
    };
  }).sort((x, y) => ORDRE_GRAVITE[x.gravite] - ORDRE_GRAVITE[y.gravite]);
}

/** Tableau (catégorie) d'une anomalie regroupée ou d'une ligne en attente, pour le filtre du rapport */
export function tableauDe(element) {
  if (element.cle?.startsWith('contrat|')) return 'contrats';
  if (element.cle?.startsWith('service|')) return 'services';
  return element.navigation?.section ?? element.anomalies?.[0]?.section ?? element.section ?? null;
}

/** Nombre de lignes à corriger par gravité (gravité la plus forte de chaque ligne) */
export function compterGroupes(groupes) {
  const n = { bloquant: 0, avertissement: 0, information: 0 };
  for (const g of groupes) n[g.gravite] += 1;
  return n;
}
