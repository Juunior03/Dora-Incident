// Lecture complète des tableaux du registre et recherche dans les listes affichées.
import { supabase } from '../../supabaseClient';
import { ANNUAIRE, SECTIONS } from './registreConfig';
import { TABLES_REGISTRE } from './tablesRegistre';

// L'API renvoie au plus 1 000 lignes par requête : lecture par pages, triée sur la clé du tableau
// pour que les pages ne se chevauchent pas
const TAILLE_PAGE = 1000;

export async function chargerTout(table, annee) {
  const cle = SECTIONS.find((s) => s.table === table)?.pk ?? [];
  let lignes = [];
  for (let debut = 0; ; debut += TAILLE_PAGE) {
    let requete = supabase.from(table).select('*').range(debut, debut + TAILLE_PAGE - 1);
    if (annee) requete = requete.eq('annee', annee); // registre de l'année affichée
    for (const colonne of cle) requete = requete.order(colonne);
    const { data, error } = await requete;
    if (error) return { data: null, error };
    lignes = lignes.concat(data || []);
    if (!data || data.length < TAILLE_PAGE) return { data: lignes, error: null };
  }
}

// Recherche insensible à la casse et aux accents ; tous les mots saisis doivent être présents
export const normaliser = (texte) => String(texte ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filtrerParRecherche(liste, recherche, textesDe) {
  const mots = normaliser(recherche).split(/\s+/).filter(Boolean);
  if (!mots.length) return liste;
  return liste.filter((element) => {
    const texte = normaliser(textesDe(element).join(' '));
    return mots.every((m) => texte.includes(m));
  });
}

// Lecture complète de l'annuaire (par pages de 1 000)
export async function chargerAnnuaire() {
  let lignes = [];
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await supabase.from(ANNUAIRE.table).select('*').order('id').range(debut, debut + 999);
    if (error) return { data: null, error };
    lignes = lignes.concat(data || []);
    if (!data || data.length < 1000) {
      lignes.sort((a, b) => a.nom_latin.localeCompare(b.nom_latin, 'fr'));
      return { data: lignes, error: null };
    }
  }
}

// Notes personnelles (registre_notes) : la base ne renvoie que celles du compte connecté.
// Une ligne est désignée par sa section et sa clé (valeurs de la clé primaire séparées par « | »).
export async function chargerNotes(annee, section) {
  const { data, error } = await supabase.from('registre_notes').select('ligne, texte').eq('annee', annee).eq('section', section);
  return error ? new Map() : new Map(data.map((n) => [n.ligne, n.texte]));
}

/** Enregistre la note (texte vide : la supprime) */
export async function enregistrerNote(annee, section, ligne, texte) {
  if (!texte.trim()) {
    return supabase.from('registre_notes').delete().eq('annee', annee).eq('section', section).eq('ligne', ligne);
  }
  return supabase.from('registre_notes').upsert({ annee, section, ligne, texte }, { onConflict: 'utilisateur,annee,section,ligne' });
}

/** Suit la ligne quand sa clé change (ex. référence de contrat modifiée) */
export async function renommerNote(annee, section, ancienne, nouvelle) {
  return supabase.from('registre_notes').update({ ligne: nouvelle }).eq('annee', annee).eq('section', section).eq('ligne', ancienne);
}

/** Toutes les notes personnelles du compte connecté, la plus récemment modifiée d'abord */
export async function chargerMesNotes() {
  return supabase.from('registre_notes').select('id, annee, section, ligne, texte, modifie_le, traitee, traitee_le')
    .order('modifie_le', { ascending: false });
}

/** Marque une note traitée (rappel effectué) ou de nouveau à traiter */
export async function marquerNote(id, traitee) {
  return supabase.from('registre_notes').update({ traitee, traitee_le: traitee ? new Date().toISOString() : null }).eq('id', id);
}

/** Nombre de notes à traiter du compte connecté (compteur de l'onglet « Mes notes ») */
export async function compterNotesATraiter() {
  const { count, error } = await supabase.from('registre_notes').select('id', { count: 'exact', head: true }).eq('traitee', false);
  return error ? null : count;
}

export async function supprimerNote(id) {
  return supabase.from('registre_notes').delete().eq('id', id);
}

/** Notes du compte connecté par tableau d'un registre : Map section -> { total, aTraiter } */
export async function compterMesNotesParSection(annee) {
  const { data, error } = await supabase.from('registre_notes').select('section, traitee').eq('annee', annee);
  const comptes = new Map();
  if (error) return comptes;
  for (const n of data) {
    const c = comptes.get(n.section) ?? { total: 0, aTraiter: 0 };
    c.total += 1;
    if (!n.traitee) c.aTraiter += 1;
    comptes.set(n.section, c);
  }
  return comptes;
}

// Registre complet d'une année (lecture paginée de chaque table)
export async function chargerRegistre(annee) {
  const entrees = await Promise.all(
    Object.entries(TABLES_REGISTRE).map(async ([cle, table]) => {
      const { data, error } = await chargerTout(table, annee);
      if (error) throw error;
      return [cle, data];
    }),
  );
  return Object.fromEntries(entrees);
}
