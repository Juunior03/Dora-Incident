// Traduction des erreurs de la base (Supabase/PostgreSQL) en messages lisibles, commune aux
// écrans de saisie et à l'import Excel. Les noms internes (tables, colonnes, contraintes) sont
// remplacés par les libellés de l'application.
import { MESSAGES_CONTRAINTES, SECTIONS } from './registreConfig';
import { libelleChamp, sectionParTable } from './libellesRegistre';
import { messageTechnique } from '../../utils/messageTechnique';

const titreTable = (table) => sectionParTable(table)?.title;

// « Key (reference_contrat, lei_entite)=(CTR-1, 9695…) … » -> { colonnes, valeurs }
function cleDuDetail(texte) {
  const m = /Key \(([^)]+)\)=\((.*)\)/.exec(texte);
  if (!m) return null;
  const colonnes = m[1].split(/,\s*/);
  // L'année du registre fait partie des clés : elle n'est pas répétée dans les messages
  if (colonnes[0] === 'annee') return { colonnes: colonnes.slice(1), valeurs: m[2].replace(/^\d{4},\s*/, '') };
  return { colonnes, valeurs: m[2] };
}

// Clé étrangère : suppression d'une ligne encore utilisée, ou valeur absente du tableau cité
function messageCleEtrangere(texte) {
  const cle = cleDuDetail(texte);
  if (/update or delete/i.test(texte)) {
    const utilisatrice = /referenced from table "([^"]+)"/.exec(texte)?.[1] ?? [...texte.matchAll(/on table "([^"]+)"/g)].at(-1)?.[1];
    const tableau = utilisatrice && titreTable(utilisatrice);
    const ou = tableau ? `« ${tableau} »` : 'un autre tableau du registre';
    return `Suppression impossible : cette ligne est utilisée dans ${ou}. Modifiez ou supprimez d'abord ces lignes.`;
  }
  const cible = /not present in table "([^"]+)"/.exec(texte)?.[1];
  const tableau = cible && titreTable(cible);
  if (cle && tableau && !/^[0-9a-f-]{36}$/i.test(cle.valeurs)) {
    return `« ${cle.valeurs} » n'existe pas dans « ${tableau} ». Créez-le d'abord dans ce tableau, ou corrigez la valeur.`;
  }
  return tableau
    ? `La valeur choisie n'existe pas (ou plus) dans « ${tableau} ».`
    : "Une valeur sélectionnée n'existe pas (ou plus) dans le registre.";
}

// Doublon : ligne déjà présente
function messageDoublon(texte, relation, contrainte) {
  const cle = cleDuDetail(texte);
  // Table retrouvée par le préfixe du nom de la contrainte (ex. ri_contrats_pkey)
  const table = relation ?? SECTIONS.map((x) => x.table).filter((t) => contrainte?.startsWith(`${t}_`))
    .sort((a, b) => b.length - a.length)[0];
  const tableau = table && titreTable(table);
  return cle && tableau
    ? `« ${cle.valeurs} » existe déjà dans « ${tableau} ».`
    : 'Cette ligne existe déjà dans le registre.';
}

// Champ obligatoire vide
function messageObligatoire(texte, relation) {
  const colonne = /column "([^"]+)"/.exec(texte)?.[1];
  return colonne && relation
    ? `Le champ « ${libelleChamp(relation, colonne)} » est obligatoire.`
    : 'Un champ obligatoire est vide.';
}

// Contrôle de valeur, nommé automatiquement « <table>_<colonne>_check » quand il porte sur une colonne
function messageControle(relation, contrainte) {
  const colonne = relation && contrainte?.startsWith(`${relation}_`) && contrainte.endsWith('_check')
    ? contrainte.slice(relation.length + 1, -'_check'.length) : null;
  const champ = colonne && sectionParTable(relation)?.fields.find((f) => f.name === colonne);
  return champ
    ? `Valeur refusée pour « ${libelleChamp(relation, colonne)} » : vérifiez son format ou choisissez une valeur de la liste.`
    : 'Valeur refusée par un contrôle du registre : vérifiez les valeurs saisies.';
}

const tableAbsente = (error, texte) => error.code === '42P01' || error.code === 'PGRST205' || /could not find the table/i.test(texte);
// Refus explicites de la base (année clôturée, action réservée au gestionnaire…) : affichés tels quels
const refusExplicite = (error) => error.code === 'P0001' || (error.code === '42501' && (error.message || '').startsWith('Seul '));

export function messageErreur(error) {
  if (!error) return '';
  const texte = `${error.message || ''} ${error.details || ''}`;
  if (tableAbsente(error, texte)) {
    return "Le registre n'est pas encore installé dans la base : appliquez la migration 20260930000000_registre_information.sql.";
  }
  if (refusExplicite(error)) return error.message;
  const contrainte = /constraint "([^"]+)"/.exec(texte)?.[1];
  if (contrainte && MESSAGES_CONTRAINTES[contrainte]) {
    return MESSAGES_CONTRAINTES[contrainte];
  }
  const relation = /relation "([^"]+)"/.exec(texte)?.[1];
  switch (error.code) {
    case '23503': return messageCleEtrangere(texte);
    case '23505': return messageDoublon(texte, relation, contrainte);
    case '23502': return messageObligatoire(texte, relation);
    case '23514': return messageControle(relation, contrainte);
    default: return messageTechnique(error);
  }
}
