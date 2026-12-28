// Lecture complète des tableaux du registre et recherche dans les listes affichées.
import { supabase } from '../../supabaseClient';
import { ANNUAIRE, SECTIONS } from './registreConfig';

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
      return { data: lignes.sort((a, b) => a.nom_latin.localeCompare(b.nom_latin, 'fr')), error: null };
    }
  }
}
