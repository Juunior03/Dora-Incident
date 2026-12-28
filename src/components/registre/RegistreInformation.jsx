// Registre d'information DORA : consultation et saisie des modèles B_01.01 à B_99.01
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { supabase } from '../../supabaseClient';
import { SECTIONS } from './registreConfig';
import { messageErreur } from './erreursBase';
import { champParCode, codeColonne, codesColonnes, libelleColonne } from './libellesRegistre';
import { chargerNotes, chargerTout, compterMesNotesParSection, compterNotesATraiter, filtrerParRecherche, renommerNote } from './donnees';
import NotePersonnelle from './NotePersonnelle';
import ChampRecherche from './ChampRecherche';
import { amenerAuFormulaire, montrerLigne } from './defilement';
import Champ from './ChampFormulaire';
import { formulaireVide, versBase, versFormulaire } from './formulaire';
import ListeRegistres from './ListeRegistres';
import AnnuairePrestataires from './AnnuairePrestataires';
import AjoutDepuisAnnuaire from './AjoutDepuisAnnuaire';
import MesNotes from './MesNotes';
import RechercheRegistre from './RechercheRegistre';
import { chargerRolesPrestataires, correspondAuFiltre, FILTRES_ROLE, ROLES } from './rolesPrestataires';
import RapportAnomalies from './RapportAnomalies';
import ExportAcpr from './ExportAcpr';
import ImportExcel from './ImportExcel';

const RAPPORT = 'anomalies';
const EXPORT = 'export';
const IMPORT = 'import';


// Retrouve la ligne visée par une anomalie du rapport, ou prépare la ligne manquante.
// Les références suivent le format de ri_anomalies() : « contrat / code prestataire / … / type ».
// Textes d'interface sortis des expressions imbriquées
const attenteEcartee = (n) => (n > 1 ? `les ${n} lignes importées en attente seront aussi écartées` : 'la ligne importée en attente sera aussi écartée');
const titreNotes = ({ total, aTraiter }) => {
  const detail = aTraiter ? `, dont ${aTraiter} à traiter` : ', toutes traitées';
  return `Vos notes personnelles : ${total}${detail}`;
};
const messageCloture = (annee, gestionnaire) => {
  const reouverture = gestionnaire ? ' Rouvrez-le depuis la liste des registres pour le modifier.' : '';
  return `Registre ${annee} clôturé : il reste consultable, contrôlable et exportable.${reouverture}`;
};
// Vue du niveau des onglets d'après l'adresse : annuaire, mes notes ou liste des registres
function vueDeLAdresse({ annuaire, notes }) {
  if (annuaire) return 'annuaire';
  return notes ? 'notes' : 'registres';
}

// Formulaire ouvert : clé de la ligne modifiée, « nouvelle » pour un ajout, null s'il est fermé
function jetonDuFormulaire(edition, cleLigne) {
  if (!edition) return null;
  return edition.original ? cleLigne(edition.original) : 'nouvelle';
}

// Bandeau des lignes importées en attente pour le tableau affiché
function messageEnAttente(n) {
  if (n > 1) {
    return `${n} lignes importées sont en attente pour ce tableau : elles n’y figurent pas encore et restent signalées comme anomalies bloquantes.`;
  }
  return '1 ligne importée est en attente pour ce tableau : elle n’y figure pas encore et reste signalée comme anomalie bloquante.';
}

// Champ à signaler dans le formulaire ouvert depuis une anomalie : obligatoire vide, valeur absente
// de sa liste, ou champ visé par l'anomalie et pas encore modifié
const estDansLaListe = (options, v) => options.some((o) => String(o.value) === v);
function valeurHorsListe(f, v, fkOptions) {
  if (f.type === 'fk') return !estDansLaListe(fkOptions[f.name] || [], v);
  if (f.type === 'select') return !estDansLaListe(f.groups ? f.groups.flatMap((g) => g.options) : f.options || [], v);
  return false;
}
function champACorriger(f, edition, fkOptions, champsVises) {
  const v = String(edition.valeurs[f.name] ?? '').trim();
  if (f.required && !v) return true;
  if (v && valeurHorsListe(f, v, fkOptions)) return true;
  return champsVises.has(f.name) && !edition.modifies?.includes(f.name);
}

// Ligne importée en attente : ses valeurs pré-remplissent le formulaire, sur la ligne
// existante si elle est déjà au registre (même clé), sinon sur une nouvelle ligne
function cibleLigneEnAttente(sectionKey, anomalie, lignes, fkOptions, section) {
  const donnees = anomalie.rejet_donnees || {};
  if (section.single) return { ligne: lignes[0] ?? null, prefill: donnees, rejet: true };
  const parCle = section.pk.every((c) => donnees[c] !== null && donnees[c] !== undefined)
    ? lignes.find((l) => section.pk.every((c) => String(l[c]) === String(donnees[c]))) : null;
  const ligne = parCle ?? cibleAnomalie(sectionKey, { ...anomalie, rejet_id: null }, lignes, fkOptions, section).ligne ?? null;
  return { ligne, prefill: donnees, rejet: true };
}

// Contrat seul (anomalie sur un contrat entier) : nouvelle ligne pré-remplie avec sa référence
const cibleContrat = (ref) => ({ ligne: null, prefill: ref ? { reference_contrat: ref } : null });

// Service contracté : « contrat / prestataire [/ fonction] / type de service »
function cibleService(ref, parts, trouver, idPrestataire) {
  if (parts.length <= 1) return cibleContrat(ref);
  const [contrat, code] = parts;
  const type = parts.at(-1);
  const fonction = parts.length === 4 ? parts[2] : null;
  const id = idPrestataire(code);
  return {
    ligne: trouver((l) => l.reference_contrat === contrat && l.prestataire_id === id
      && l.type_service === type && (!fonction || l.fonction_id === fonction)),
  };
}

function cibleAnomalie(sectionKey, anomalie, lignes, fkOptions, section) {
  if (!anomalie) return {};
  if (anomalie.rejet_id) return cibleLigneEnAttente(sectionKey, anomalie, lignes, fkOptions, section);
  const ref = anomalie.reference;
  const parts = ref ? ref.split(' / ') : [];
  const idPrestataire = (code) =>
    (fkOptions.prestataire_id || []).find((o) => o.row?.code === code)?.value;
  const trouver = (predicat) => lignes.find(predicat) ?? null;

  switch (sectionKey) {
    case 'teneur':
      return { ligne: lignes[0] ?? null };
    case 'entites':
      return { ligne: trouver((l) => l.lei === ref) };
    case 'succursales':
      return { ligne: trouver((l) => l.code === ref) };
    case 'prestataires':
      return { ligne: trouver((l) => l.code === ref) };
    case 'fonctions':
      return { ligne: trouver((l) => l.identifiant === ref) };
    case 'contrats':
      return { ligne: trouver((l) => l.reference === ref) };
    case 'services':
      return cibleService(ref, parts, trouver, idPrestataire);
    case 'evaluations': {
      const [contrat, code, type] = parts;
      const id = idPrestataire(code);
      return {
        ligne: trouver((l) => l.reference_contrat === contrat && l.prestataire_id === id && l.type_service === type),
        prefill: { reference_contrat: contrat, prestataire_id: id, type_service: type },
      };
    }
    case 'sous_traitance': {
      const [contrat, type] = parts;
      return { ligne: trouver((l) => l.reference_contrat === contrat && l.type_service === type) };
    }
    case 'signataires_reception':
    case 'signataires_fourniture':
      return cibleContrat(ref);
    default:
      return {};
  }
}

function EditeurSection({ annee, section, lectureSeule, onChangement, anomalie, onRetourRapport, ligneAOuvrir, versLaNote = true, rechercheInitiale = '' }) {
  const [lignes, setLignes] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState('');
  const [fkOptions, setFkOptions] = useState({});
  const [edition, setEdition] = useState(null); // { original: ligne|null, valeurs }
  const [enregistrement, setEnregistrement] = useState(false);
  const [recherche, setRecherche] = useState(rechercheInitiale);
  const [ajoutAnnuaire, setAjoutAnnuaire] = useState(false);
  const [notes, setNotes] = useState(new Map()); // notes personnelles du compte connecté, par clé de ligne
  // Tableau B_05.01 : rôle déduit de chaque ligne (prestataire direct, sous-traitant, mère ultime)
  const avecRoles = section.key === 'prestataires';
  const [roles, setRoles] = useState(new Map());
  const [filtreRole, setFiltreRole] = useState('');
  const refFormulaire = useRef(null);
  const [ligneAMontrer, setLigneAMontrer] = useState(null);
  const cleLigne = (ligne) => section.pk.map((c) => ligne[c]).join('|');
  const [info, setInfo] = useState('');
  // Lignes importées en attente pour ce tableau (ri_import_rejets) : elles n'y figurent pas encore
  const [enAttente, setEnAttente] = useState(0);
  const compterEnAttente = useCallback(async () => {
    const { count, error } = await supabase.from('ri_import_rejets').select('*', { count: 'exact', head: true })
      .eq('annee', annee).eq('section', section.key);
    setEnAttente(error ? 0 : count ?? 0);
  }, [section, annee]);

  const champsFk = useMemo(() => section.fields.filter((f) => f.type === 'fk'), [section]);
  // Champs proposés par défaut avec l'entité qui tient le registre (registre individuel)
  const [leiTeneur, setLeiTeneur] = useState(null);
  const avecDefautTeneur = section.fields.some((f) => f.defautTeneur);
  // Formulaire d'une nouvelle ligne : valeurs par défaut, dont l'entité qui tient le registre si elle
  // figure parmi les entités du périmètre (sinon le champ reste à choisir)
  const nouvelleLigne = () => {
    const valeurs = formulaireVide(section);
    for (const f of section.fields.filter((x) => x.defautTeneur)) {
      if (leiTeneur && (fkOptions[f.name] || []).some((o) => o.value === leiTeneur)) valeurs[f.name] = leiTeneur;
    }
    return valeurs;
  };

  const charger = useCallback(async () => {
    setChargement(true);
    setErreur('');
    const [{ data, error }, mesNotes] = await Promise.all([chargerTout(section.table, annee), chargerNotes(annee, section.key), compterEnAttente()]);
    setNotes(mesNotes);
    if (error) {
      setErreur(messageErreur(error));
      setLignes([]);
    } else {
      setLignes(data);
      if (avecRoles) setRoles(await chargerRolesPrestataires(annee, data));
    }

    const options = {};
    for (const f of champsFk) {
      const res = await chargerTout(f.fk.table, annee);
      options[f.name] = (res.data || []).map((r) => ({ value: r[f.fk.value], label: f.fk.label(r), row: r }));
    }
    setFkOptions(options);
    if (avecDefautTeneur) {
      const { data: teneur } = await supabase.from('ri_teneur_registre').select('lei').eq('annee', annee).maybeSingle();
      setLeiTeneur(teneur?.lei ?? null);
    }
    setChargement(false);
  }, [section, champsFk, compterEnAttente, annee, avecRoles, avecDefautTeneur]);

  useEffect(() => {
    setEdition(null);
    charger();
  }, [charger]);

  const cible = useMemo(
    () => (chargement ? {} : cibleAnomalie(section.key, anomalie, lignes, fkOptions, section)),
    [chargement, section, anomalie, lignes, fkOptions],
  );
  const [anomalieOuverte, setAnomalieOuverte] = useState(null);
  const [rejetTraite, setRejetTraite] = useState(null); // null | 'enregistre' | 'ecarte'
  // Ligne demandée depuis « Mes notes » : son formulaire s'ouvre sur la note
  const [versNote, setVersNote] = useState(false);
  const [ligneOuverte, setLigneOuverte] = useState(null);
  useEffect(() => {
    if (!anomalie || chargement || anomalieOuverte === anomalie) return;
    setAnomalieOuverte(anomalie);
    if (cible.rejet && !lectureSeule) ouvrirAvecValeurs(cible.ligne, cible.prefill);
    else if (cible.ligne) ouvrir(cible.ligne);
    else if (cible.prefill && !lectureSeule) ouvrirLigneManquante();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anomalie, chargement, cible]);

  // Formulaire de la ligne (ou d'une nouvelle ligne) complété par les valeurs lues dans le fichier
  const ouvrirAvecValeurs = (ligne, valeursFichier) => {
    setErreur('');
    const valeurs = Object.fromEntries(section.fields.map((f) => {
      const v = valeursFichier?.[f.name];
      return [f.name, v !== null && v !== undefined ? versFormulaire(f, v) : versFormulaire(f, ligne?.[f.name])];
    }));
    setEdition({ original: ligne, valeurs });
  };

  const retirerRejet = async () => {
    const { error } = await supabase.from('ri_import_rejets').delete().eq('id', anomalie.rejet_id);
    if (error) setErreur(messageErreur(error));
    else {
      compterEnAttente();
      onChangement();
    }
    return !error;
  };

  const ecarterRejet = async () => {
    if (!globalThis.confirm("Écarter définitivement cette ligne importée ? Ses valeurs ne seront pas reprises dans le registre.")) return;
    if (await retirerRejet()) {
      setEdition(null);
      setRejetTraite('ecarte');
    }
  };

  const ecarterTousRejets = async () => {
    const texte = enAttente > 1 ? `les ${enAttente} lignes importées en attente` : 'la ligne importée en attente';
    if (!globalThis.confirm(`Écarter définitivement ${texte} pour « ${section.title} » ? Leurs valeurs ne seront pas reprises dans le registre ; il faudra les réimporter pour les récupérer.`)) return;
    const { error } = await supabase.from('ri_import_rejets').delete().eq('annee', annee).eq('section', section.key);
    if (error) {
      setErreur(messageErreur(error));
      return;
    }
    setEnAttente(0);
    onChangement();
  };

  const ouvrirLigneManquante = () => {
    setErreur('');
    const valeurs = nouvelleLigne();
    for (const [cle, valeur] of Object.entries(cible.prefill || {})) {
      if (valeur !== undefined && valeur !== null) valeurs[cle] = String(valeur);
    }
    setEdition({ original: null, valeurs });
  };

  const libelle = (field, value) => {
    if (value === null || value === undefined || value === '') return '—';
    if (field.type === 'fk') return fkOptions[field.name]?.find((o) => o.value === value)?.label ?? value;
    if (field.type === 'select') {
      const toutes = field.groups ? field.groups.flatMap((g) => g.options) : field.options;
      return toutes.find((o) => o.value === value)?.label ?? value;
    }
    if (field.type === 'bool' || field.type === 'boolRequired') return value ? 'Oui' : 'Non';
    if (field.type === 'countries') return value.join(', ');
    return String(value);
  };

  const ouvrir = (ligne) => {
    setErreur('');
    setEdition({
      original: ligne,
      valeurs: ligne
        ? Object.fromEntries(section.fields.map((f) => [f.name, versFormulaire(f, ligne[f.name])]))
        : nouvelleLigne(),
    });
  };

  const enregistrer = async () => {
    const manquants = section.fields.filter((f) => f.required && !String(edition.valeurs[f.name] ?? '').trim());
    if (manquants.length) {
      setErreur(`Champs obligatoires manquants : ${manquants.map((f) => f.label).join(', ')}.`);
      return;
    }
    const payload = Object.fromEntries(section.fields.map((f) => [f.name, versBase(f, edition.valeurs[f.name])]));

    setEnregistrement(true);
    let requete;
    if (edition.original) {
      requete = supabase.from(section.table).update(payload).eq('annee', annee);
      for (const col of section.pk) requete = requete.eq(col, edition.original[col]);
    } else {
      requete = supabase.from(section.table).insert({ ...payload, annee });
    }
    const { error } = await requete;
    setEnregistrement(false);

    if (error) {
      setErreur(messageErreur(error));
      return;
    }
    // Ligne retrouvée après l'enregistrement, sous sa clé éventuellement modifiée
    // (clé saisie dans le formulaire, sinon celle de la ligne d'origine, ex. identifiant technique)
    const aMontrer = section.pk.every((c) => payload[c] != null) ? payload : edition.original;
    setLigneAMontrer(aMontrer ? cleLigne(aMontrer) : null);
    // Clé de la ligne modifiée : la note personnelle la suit
    if (edition.original && aMontrer && cleLigne(aMontrer) !== cleLigne(edition.original) && notes.has(cleLigne(edition.original))) {
      await renommerNote(annee, section.key, cleLigne(edition.original), cleLigne(aMontrer));
    }
    setEdition(null);
    // Ligne en attente corrigée : elle a rejoint le registre, on la retire de l'attente
    if (cible.rejet && !rejetTraite && (await retirerRejet())) setRejetTraite('enregistre');
    await charger();
    onChangement();
  };

  const supprimer = async (ligne) => {
    // Dernière ligne : le tableau est vidé, la base efface aussi ses lignes en attente
    const derniere = lignes.length === 1 && enAttente > 0;
    const texte = derniere
      ? `Supprimer cette ligne du registre ? C'est la dernière du tableau : ${attenteEcartee(enAttente)}.`
      : 'Supprimer cette ligne du registre ?';
    if (!globalThis.confirm(texte)) return;
    let requete = supabase.from(section.table).delete().eq('annee', annee);
    for (const col of section.pk) requete = requete.eq(col, ligne[col]);
    const { error } = await requete;
    if (error) {
      setErreur(messageErreur(error));
      return;
    }
    await charger();
    onChangement();
  };

  // Champs encadrés en rouge quand le formulaire est ouvert depuis le rapport d'anomalies :
  // le champ visé par l'anomalie (tant qu'il n'a pas été modifié), les champs obligatoires vides
  // et les listes dont la valeur n'est pas proposée (ex. prestataire inconnu d'une ligne importée)
  const champsVises = useMemo(() => {
    const noms = new Set();
    for (const code of codesColonnes(anomalie?.modele, anomalie?.colonne)) {
      if (code.endsWith('.0010') || code.startsWith('B_99')) continue; // ligne entière, options de B_99.01
      const trouve = champParCode(code);
      if (trouve && trouve.section.key === section.key) noms.add(trouve.champ.name);
    }
    return noms;
  }, [anomalie, section]);
  const champsACorriger = useMemo(() => {
    const set = new Set();
    if (!anomalie || !edition || lectureSeule) return set;
    for (const f of section.fields) {
      if (champACorriger(f, edition, fkOptions, champsVises)) set.add(f.name);
    }
    return set;
  }, [anomalie, edition, lectureSeule, section, fkOptions, champsVises]);
  useEffect(() => {
    if (!ligneAOuvrir || chargement || ligneOuverte === ligneAOuvrir) return;
    setLigneOuverte(ligneAOuvrir);
    const ligne = lignes.find((l) => cleLigne(l) === ligneAOuvrir);
    if (ligne) {
      setVersNote(versLaNote);
      ouvrir(ligne);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ligneAOuvrir, chargement, lignes]);

  // À l'ouverture du formulaire (ou d'une autre ligne) : la note si on vient de « Mes notes », le
  // premier champ à corriger s'il y en a, sinon le formulaire lui-même, est amené à l'écran
  const jetonFormulaire = jetonDuFormulaire(edition, cleLigne);
  useEffect(() => {
    if (!jetonFormulaire) return;
    const note = versNote ? document.querySelector('[data-note-personnelle]') : null;
    if (note) {
      setVersNote(false);
      amenerAuFormulaire(note);
      note.classList.add('ring-2', 'ring-amber-400');
      setTimeout(() => note.classList.remove('ring-2', 'ring-amber-400'), 2000);
      return;
    }
    const el = anomalie ? document.querySelector('[data-a-corriger]') : null;
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.querySelector('input, select, textarea')?.focus({ preventScroll: true });
    } else {
      amenerAuFormulaire(refFormulaire.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jetonFormulaire]);
  // À la fermeture : retour sur la ligne modifiée, une fois le tableau rechargé
  useEffect(() => {
    if (!ligneAMontrer || chargement || edition) return;
    montrerLigne(ligneAMontrer);
    setLigneAMontrer(null);
  }, [ligneAMontrer, chargement, edition, lignes]);

  const colonnes = section.fields.filter((f) => f.list);
  // Recherche sur les valeurs affichées (libellés des listes) et les valeurs brutes de chaque champ
  const libellesRoles = (ligne) => (roles.get(ligne.id)?.roles ?? []).map((x) => ROLES[x].libelle);
  const lignesDuRole = avecRoles ? lignes.filter((l) => correspondAuFiltre(roles.get(l.id), filtreRole)) : lignes;
  const lignesFiltrees = filtrerParRecherche(lignesDuRole, recherche,
    (ligne) => [...section.fields.flatMap((f) => [libelle(f, ligne[f.name]), ligne[f.name]]), notes.get(cleLigne(ligne)),
      ...(avecRoles ? libellesRoles(ligne) : [])]);
  const badgesRole = (ligne) => {
    const info = roles.get(ligne.id);
    if (!info) return null;
    return info.roles.map((x) => (
      <span key={x} className={`inline-block mr-1 mb-1 px-2 py-0.5 rounded-full text-xs whitespace-nowrap ${ROLES[x].classes}`}
        title={x === 'mere' ? `Mère ultime de : ${info.filiales.join(', ')}` : undefined}>
        {ROLES[x].libelle}{x === 'mere' ? ` · ${info.filiales.length}` : ''}
      </span>
    ));
  };
  const peutAjouter = !lectureSeule && !(section.single && lignes.length > 0);

  return (
    <div>
      <div className="flex items-start justify-between gap-4 mb-4">
        <div>
          <h3 className="text-xl font-semibold">{section.title}</h3>
          <p className="text-xs opacity-60">Modèle {section.code}</p>
          {section.intro && <p className="text-sm opacity-80 mt-1">{section.intro}</p>}
        </div>
        {peutAjouter && !edition && (
          <span className="flex flex-wrap justify-end gap-2 shrink-0">
            {section.key === 'prestataires' && (
              <button onClick={() => setAjoutAnnuaire(true)} className="px-4 py-2 rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 transition-colors">
                Ajouter depuis l&apos;annuaire
              </button>
            )}
            <button onClick={() => ouvrir(null)} className="px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors">
              Ajouter
            </button>
          </span>
        )}
      </div>

      {ajoutAnnuaire && (
        <AjoutDepuisAnnuaire annee={annee} presents={lignes} onFermer={() => setAjoutAnnuaire(false)}
          onAjoute={async (n) => {
            setAjoutAnnuaire(false);
            setInfo(`${n} prestataire${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''} depuis l'annuaire : complétez les dépenses annuelles, la monnaie et l'entreprise mère si nécessaire.`);
            await charger();
            onChangement();
          }} />
      )}
      {info && (
        <div className="mb-4 p-3 rounded-lg bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200 text-sm flex justify-between gap-3">
          <span>{info}</span>
          <button type="button" onClick={() => setInfo('')} aria-label="Fermer" className="opacity-60 hover:opacity-100">✕</button>
        </div>
      )}

      {!chargement && enAttente > 0 && !anomalie && (
        <div className="mb-4 p-3 rounded-lg bg-orange-50 dark:bg-orange-900/30 text-orange-900 dark:text-orange-100 text-sm flex flex-wrap items-center justify-between gap-3">
          <span>
            {messageEnAttente(enAttente)}
          </span>
          <span className="flex gap-2 shrink-0">
            {onRetourRapport && (
              <button onClick={onRetourRapport} className="px-3 py-1 rounded-lg bg-white/70 dark:bg-gray-800 hover:bg-white">
                Voir dans le rapport
              </button>
            )}
            {!lectureSeule && (
              <button onClick={ecarterTousRejets} className="px-3 py-1 rounded-lg bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-200 hover:bg-red-200">
                Écarter toutes
              </button>
            )}
          </span>
        </div>
      )}

      {anomalie && rejetTraite && (
        <div className="mb-4 p-3 rounded-lg bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200 text-sm flex justify-between items-start gap-4">
          <p>
            {rejetTraite === 'enregistre'
              ? 'Ligne enregistrée dans le registre et retirée des lignes en attente.'
              : 'Ligne importée écartée : elle ne figure plus dans le rapport d’anomalies.'}
          </p>
          <button onClick={onRetourRapport} className="px-3 py-1 rounded-lg bg-white/70 dark:bg-gray-800 hover:bg-white shrink-0">
            Retour au rapport
          </button>
        </div>
      )}

      {anomalie && !rejetTraite && (
        <div className="mb-4 p-3 rounded-lg bg-yellow-50 dark:bg-yellow-900/30 text-yellow-900 dark:text-yellow-100 text-sm flex justify-between items-start gap-4">
          <div>
            {anomalie.details ? (
              <>
                <p className="font-medium">
                  Anomalie à corriger — {anomalie.details.length} points
                  {anomalie.reference && <span className="font-normal"> · {anomalie.reference}</span>}
                </p>
                <ul className="mt-1 list-disc pl-5 space-y-1">
                  {anomalie.details.map((d) => (
                    <li key={`${d.colonne}|${d.message}`}>
                      <span className="font-medium">{libelleColonne(d.modele, d.colonne) ?? codeColonne(d.modele, d.colonne)}</span>
                      <span className="opacity-60"> ({codeColonne(d.modele, d.colonne)})</span> : {d.message}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <>
                <p className="font-medium">
                  Anomalie à corriger — {libelleColonne(anomalie.modele, anomalie.colonne) ?? codeColonne(anomalie.modele, anomalie.colonne)}
                  <span className="font-normal opacity-60"> ({codeColonne(anomalie.modele, anomalie.colonne)})</span>
                  {anomalie.reference && <span className="font-normal"> · {anomalie.reference}</span>}
                </p>
                <p className="mt-1">{anomalie.message}</p>
              </>
            )}
            {!chargement && cible.rejet && !lectureSeule && (
              <p className="mt-1 opacity-80">
                Le formulaire ci-dessous reprend les valeurs du fichier{cible.ligne ? ' sur la ligne déjà présente au registre' : ''} :
                complétez ou corrigez les champs signalés puis enregistrez.
              </p>
            )}
            {!chargement && !cible.rejet && !cible.ligne && !cible.prefill && !lectureSeule && (
              <p className="mt-1 opacity-80">Utilisez « Ajouter » pour créer la ligne manquante.</p>
            )}
            {!chargement && !cible.rejet && cible.ligne && (
              <p className="mt-1 opacity-80">La ligne concernée est ouverte ci-dessous.</p>
            )}
          </div>
          <div className="flex flex-col gap-2 shrink-0">
            {!lectureSeule && !chargement && cible.rejet && !edition && (
              <button onClick={() => ouvrirAvecValeurs(cible.ligne, cible.prefill)} className="px-3 py-1 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700">
                Reprendre la ligne importée
              </button>
            )}
            {!lectureSeule && !chargement && cible.rejet && (
              <button onClick={ecarterRejet} className="px-3 py-1 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 hover:bg-red-100">
                Écarter cette ligne
              </button>
            )}
            {!lectureSeule && !chargement && !cible.rejet && !cible.ligne && cible.prefill && !edition && (
              <button onClick={ouvrirLigneManquante} className="px-3 py-1 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700">
                Ajouter la ligne manquante
              </button>
            )}
            <button onClick={onRetourRapport} className="px-3 py-1 rounded-lg bg-white/70 dark:bg-gray-800 hover:bg-white">
              Retour au rapport
            </button>
          </div>
        </div>
      )}

      {erreur && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-sm">{erreur}</div>
      )}

      {edition && (
        <div ref={refFormulaire} className="apparition-formulaire mb-6 p-4 rounded-xl border dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50 scroll-mt-[calc(var(--entete)+1rem)]">
          <h4 className="font-medium mb-3">{edition.original ? 'Modifier la ligne' : 'Nouvelle ligne'}</h4>
          {avecRoles && edition.original && roles.get(edition.original.id) && (
            <p className="mb-3 text-sm flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="opacity-70">Rôle dans le registre :</span>
              {badgesRole(edition.original)}
              {roles.get(edition.original.id).filiales.length > 0 && (
                <span className="opacity-70">— mère ultime de {roles.get(edition.original.id).filiales.join(', ')}</span>
              )}
            </p>
          )}
          {champsACorriger.size > 0 && (
            <p className="mb-3 text-sm text-red-700 dark:text-red-300">
              Les champs encadrés en rouge sont à compléter ou à corriger pour résoudre l'anomalie.
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {section.fields.map((f) => (
              <Champ
                key={f.name}
                field={f}
                value={edition.valeurs[f.name] ?? ''}
                onChange={(v) => setEdition((e) => ({
                  ...e, valeurs: { ...e.valeurs, [f.name]: v }, modifies: [...(e.modifies || []), f.name],
                }))}
                disabled={lectureSeule}
                fkOptions={fkOptions[f.name]}
                aCorriger={champsACorriger.has(f.name)}
              />
            ))}
          </div>
          {edition.original && (
            <NotePersonnelle key={cleLigne(edition.original)} annee={annee} section={section.key} ligne={cleLigne(edition.original)}
              texte={notes.get(cleLigne(edition.original))}
              onChange={(texte) => {
                setNotes((n) => {
                  const copie = new Map(n);
                  if (texte) copie.set(cleLigne(edition.original), texte); else copie.delete(cleLigne(edition.original));
                  return copie;
                });
                onChangement(); // repère des tableaux annotés dans le panneau de gauche
              }} />
          )}
          <div className="mt-4 flex justify-end gap-2">
            <button onClick={() => { setLigneAMontrer(edition.original ? cleLigne(edition.original) : null); setEdition(null); setErreur(''); }} className="px-4 py-2 rounded-lg bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 transition-colors">
              {lectureSeule ? 'Fermer' : 'Annuler'}
            </button>
            {!lectureSeule && (
              <button onClick={enregistrer} disabled={enregistrement} className="px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-50">
                {enregistrement ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            )}
          </div>
        </div>
      )}

      {chargement && <p className="text-sm opacity-70">Chargement…</p>}
      {!chargement && lignes.length === 0 && (
        <p className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm">Aucune ligne pour le moment.</p>
      )}
      {!chargement && lignes.length > 0 && (
        <>
        {avecRoles && (
          <div className="flex flex-wrap items-center gap-2 mb-3" role="radiogroup" aria-label="Rôle dans le registre">
            {FILTRES_ROLE.map(([v, lib]) => {
              const n = lignes.filter((l) => correspondAuFiltre(roles.get(l.id), v)).length;
              return (
                <button key={v || 'tous'} type="button" role="radio" aria-checked={filtreRole === v} onClick={() => setFiltreRole(v)}
                  className={`px-3 py-1 rounded-full text-sm transition-colors ${filtreRole === v
                    ? 'bg-indigo-600 text-white' : 'bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}`}>
                  {lib}<span className={`ml-1.5 text-xs ${filtreRole === v ? 'opacity-90' : 'opacity-60'}`}>{n}</span>
                </button>
              );
            })}
            <span className="text-xs opacity-60 ml-1">Rôle déduit des services contractés, de la sous-traitance et des rattachements à une mère ultime.</span>
          </div>
        )}
        <ChampRecherche valeur={recherche} onChange={setRecherche} resultats={lignesFiltrees.length} total={lignesDuRole.length}
          placeholder={`Rechercher dans « ${section.title} » (${lignes.length.toLocaleString('fr-FR')} ligne${lignes.length > 1 ? 's' : ''})`} />
        {lignesFiltrees.length === 0 ? (
          <p className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm">
            {recherche.trim() ? `Aucune ligne ne correspond à « ${recherche.trim()} ».` : 'Aucune ligne pour ce rôle.'}
          </p>
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left border-b dark:border-gray-700">
                {colonnes.map((f) => <th key={f.name} className="py-2 pr-4 font-medium">{f.label}</th>)}
                {avecRoles && <th className="py-2 pr-4 font-medium">Rôle</th>}
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {lignesFiltrees.map((ligne) => (
                <tr key={cleLigne(ligne)} data-ligne={cleLigne(ligne)} className="border-b dark:border-gray-800 align-top">
                  {colonnes.map((f, i) => (
                    <td key={f.name} className="py-2 pr-4">
                      {libelle(f, ligne[f.name])}
                      {i === 0 && notes.has(cleLigne(ligne)) && (
                        <span title={`Votre note : ${notes.get(cleLigne(ligne)).slice(0, 140)}`} aria-label="Vous avez une note personnelle sur cette ligne"
                          className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-amber-400 align-middle" />
                      )}
                    </td>
                  ))}
                  {avecRoles && <td className="py-2 pr-4">{badgesRole(ligne)}</td>}
                  <td className="py-2 whitespace-nowrap text-right">
                    <button onClick={() => ouvrir(ligne)} className="px-3 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 mr-2">
                      {lectureSeule ? 'Voir' : 'Modifier'}
                    </button>
                    {!lectureSeule && (
                      <button onClick={() => supprimer(ligne)} className="px-3 py-1 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300">
                        Supprimer
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
        </>
      )}
    </div>
  );
}

EditeurSection.propTypes = {
  annee: PropTypes.number.isRequired,
  section: PropTypes.object.isRequired,
  lectureSeule: PropTypes.bool.isRequired,
  onChangement: PropTypes.func.isRequired,
  anomalie: PropTypes.object,
  onRetourRapport: PropTypes.func,
  ligneAOuvrir: PropTypes.string,
  versLaNote: PropTypes.bool,
  rechercheInitiale: PropTypes.string,
};

// Barre de défilement visible pendant le défilement, masquée 3 s après le dernier mouvement
// (affichée aussi 3 s à l'ouverture, pour signaler que la liste défile)
// #registre -> liste des registres ; #registre/annuaire -> annuaire des prestataires ;
// #registre/<année>/<section> -> registre ouvert (#registre/<section> : liste)
function lireAdresseRegistre() {
  const [segment, a, b] = (globalThis.location?.hash ?? '').replace(/^#\/?/, '').split('/');
  if (segment === 'registre' && a === 'annuaire') return { annuaire: true };
  if (segment === 'registre' && a === 'notes') return { notes: true };
  if (segment !== 'registre' || !/^\d{4}$/.test(a ?? '')) return {};
  const connues = [RAPPORT, EXPORT, IMPORT, ...SECTIONS.map((x) => x.key)];
  return { annee: Number(a), cle: connues.includes(b) ? b : null };
}

const adresseListe = (vue) => ({ annuaire: '#registre/annuaire', notes: '#registre/notes' }[vue] ?? '#registre');

function useBarreDiscrete() {
  // Référence par fonction : le panneau peut apparaître après le premier affichage (liste des registres)
  const nettoyage = useRef(null);
  return useCallback((el) => {
    nettoyage.current?.();
    nettoyage.current = null;
    if (!el) return;
    let minuterie;
    const montrer = () => {
      el.classList.add('defilement-actif');
      clearTimeout(minuterie);
      minuterie = setTimeout(() => el.classList.remove('defilement-actif'), 3000);
    };
    montrer();
    el.addEventListener('scroll', montrer, { passive: true });
    nettoyage.current = () => { el.removeEventListener('scroll', montrer); clearTimeout(minuterie); };
  }, []);
}

export default function RegistreInformation({ roleRegistre }) {
  const refPanneau = useBarreDiscrete();
  // Adresse : #registre = liste des registres ; #registre/<année>/<section> = un registre ouvert.
  // Conservée pour retrouver la même vue après un rafraîchissement ; « Précédent » ramène à la liste.
  const adresse = useMemo(() => lireAdresseRegistre(), []);
  const [active, setActive] = useState(adresse.cle ?? SECTIONS[0].key);
  const [annees, setAnnees] = useState(null); // null = chargement
  const [erreurAnnees, setErreurAnnees] = useState('');
  const [annee, setAnnee] = useState(adresse.annee ?? null); // null = liste des registres ou annuaire
  const [vueListe, setVueListe] = useState(vueDeLAdresse(adresse));
  const [ligneCible, setLigneCible] = useState(null); // ligne à ouvrir, demandée depuis « Mes notes »
  const [notesATraiter, setNotesATraiter] = useState(null); // compteur de l'onglet « Mes notes »
  const compterNotes = useCallback(async () => setNotesATraiter(await compterNotesATraiter()), []);
  useEffect(() => {
    if (!annee) compterNotes(); // à chaque retour au niveau des onglets
  }, [annee, compterNotes]);
  useEffect(() => {
    const cible = annee ? `#registre/${annee}/${active}` : adresseListe(vueListe);
    if (globalThis.location.hash !== cible) globalThis.history.replaceState(null, '', cible);
  }, [annee, active, vueListe]);
  useEffect(() => {
    const suivre = () => {
      const { annee: a, cle, annuaire, notes } = lireAdresseRegistre();
      setAnomalieCible(null);
      setLigneCible(null);
      setAnnee(a ?? null);
      setVueListe(vueDeLAdresse({ annuaire, notes }));
      if (cle) setActive(cle);
    };
    globalThis.addEventListener('popstate', suivre);
    return () => globalThis.removeEventListener('popstate', suivre);
  }, []);
  // Ouverture d'un registre : sur l'écran demandé, sinon sur le dernier tableau consulté
  // (l'export ne s'ouvre que depuis le menu « ⋯ » de la liste des registres)
  const ouvrirRegistre = (a, cle = null) => {
    const ecran = cle ?? (active === EXPORT ? SECTIONS[0].key : active);
    globalThis.history.pushState(null, '', `#registre/${a}/${ecran}`);
    setAnomalieCible(null);
    setLigneCible(null);
    setActive(ecran);
    setAnnee(a);
  };
  const ouvrirNote = (n) => {
    globalThis.history.pushState(null, '', `#registre/${n.annee}/${n.section}`);
    setAnomalieCible(null);
    setLigneCible(n.ligne);
    setVersLaNote(true);
    setRechercheCible('');
    setActive(n.section);
    setAnnee(n.annee);
  };
  // Recherche dans tout le registre : ouverture d'une ligne, ou d'un tableau filtré sur le texte cherché
  const [versLaNote, setVersLaNote] = useState(true);
  const [rechercheCible, setRechercheCible] = useState('');
  const [jetonCible, setJetonCible] = useState(0); // rouvre la ligne même si on la choisit deux fois de suite
  const ouvrirLigneTrouvee = (cle, ligne) => {
    globalThis.history.pushState(null, '', `#registre/${annee}/${cle}`);
    setAnomalieCible(null);
    setRechercheCible('');
    setVersLaNote(false);
    setLigneCible(ligne);
    setJetonCible((j) => j + 1);
    setActive(cle);
  };
  const ouvrirTableauFiltre = (cle, texte) => {
    globalThis.history.pushState(null, '', `#registre/${annee}/${cle}`);
    setAnomalieCible(null);
    setLigneCible(null);
    setRechercheCible(texte);
    setActive(cle);
  };
  const retourListe = () => {
    globalThis.history.pushState(null, '', '#registre');
    setAnomalieCible(null);
    setLigneCible(null);
    setVueListe('registres');
    setAnnee(null);
  };
  const changerVueListe = (v) => {
    globalThis.history.pushState(null, '', adresseListe(v));
    setVueListe(v);
  };
  const [compteurs, setCompteurs] = useState({});
  const [enAttente, setEnAttente] = useState({});
  const [notesParSection, setNotesParSection] = useState(new Map()); // mes notes par tableau de l'année
  const [anomalieCible, setAnomalieCible] = useState(null);
  const courante = annees?.find((a) => a.annee === annee);
  const cloture = courante?.statut === 'cloture';
  const gestionnaire = roleRegistre === 'gestionnaire';
  const lectureSeule = !gestionnaire || cloture;

  // Années du registre ; une année de l'adresse qui n'existe pas ramène à la liste
  const chargerAnnees = useCallback(async () => {
    const { data, error } = await supabase.from('registre_annees').select('annee, statut, cloture_le').order('annee');
    if (error) {
      setErreurAnnees(['42P01', 'PGRST205'].includes(error.code) || /registre_annees/.test(error.message ?? '')
        ? "Le registre par année n'est pas encore installé dans la base : la migration 20261013000000_registre_par_annee doit être appliquée."
        : messageErreur(error));
      setAnnees([]);
      return;
    }
    setAnnees(data);
    setAnnee((actuelle) => (data.some((a) => a.annee === actuelle) ? actuelle : null));
  }, []);
  useEffect(() => {
    chargerAnnees();
  }, [chargerAnnees]);

  const creerAnnee = async (nouvelle, depuis) => {
    const { error } = await supabase.rpc('ri_creer_annee', { p_annee: nouvelle, p_depuis: depuis });
    if (error) return messageErreur(error);
    await chargerAnnees();
    return null;
  };
  const cloturerAnnee = async (a) => {
    if (!globalThis.confirm(`Clôturer le registre ${a} ?\n\nIl passera en lecture seule : plus aucune modification, import ni correction ne sera possible. Il restera consultable, contrôlable et exportable. Un gestionnaire pourra le rouvrir si une correction est demandée.`)) return;
    const { error } = await supabase.rpc('ri_cloturer_annee', { p_annee: a });
    if (error) globalThis.alert(messageErreur(error));
    await chargerAnnees();
  };
  const rouvrirAnnee = async (a) => {
    if (!globalThis.confirm(`Rouvrir le registre ${a} ? Il redeviendra modifiable.`)) return;
    const { error } = await supabase.rpc('ri_rouvrir_annee', { p_annee: a });
    if (error) globalThis.alert(messageErreur(error));
    await chargerAnnees();
  };

  const ouvrirSection = (cle, anomalie = null) => {
    setAnomalieCible(anomalie);
    setLigneCible(null);
    setRechercheCible('');
    setActive(cle);
  };

  const chargerCompteurs = useCallback(async () => {
    if (!annee) return;
    const [resultats, attente, mesNotes] = await Promise.all([
      Promise.all(SECTIONS.map((s) => supabase.from(s.table).select('*', { count: 'exact', head: true }).eq('annee', annee))),
      Promise.all(SECTIONS.map((s) => supabase.from('ri_import_rejets').select('*', { count: 'exact', head: true })
        .eq('annee', annee).eq('section', s.key))),
      compterMesNotesParSection(annee),
    ]);
    setCompteurs(Object.fromEntries(SECTIONS.map((s, i) => [s.key, resultats[i].count ?? null])));
    setEnAttente(Object.fromEntries(SECTIONS.map((s, i) => [s.key, attente[i].error ? 0 : attente[i].count ?? 0])));
    setNotesParSection(mesNotes);
  }, [annee]);

  useEffect(() => {
    chargerCompteurs();
  }, [chargerCompteurs]);

  const section = SECTIONS.find((s) => s.key === active);

  if (annees === null) return <p className="p-6 text-sm opacity-70">Chargement des registres…</p>;
  if (erreurAnnees) return <div className="p-6 rounded-2xl bg-white/90 dark:bg-white/5 shadow text-sm">{erreurAnnees}</div>;
  if (!annee) {
    return (
      <div>
        <div role="tablist" aria-label="Registre d'information" className="flex gap-1 mb-4">
          {[['registres', 'Registres'], ['annuaire', 'Annuaire des prestataires'], ['notes', 'Mes notes']].map(([v, libelle]) => (
            <button key={v} type="button" role="tab" aria-selected={vueListe === v} onClick={() => changerVueListe(v)}
              className={`px-4 py-2 rounded-lg text-sm transition-colors ${vueListe === v
                ? 'bg-white dark:bg-white/10 shadow font-medium text-indigo-700 dark:text-indigo-300'
                : 'opacity-70 hover:opacity-100 hover:bg-white/60 dark:hover:bg-white/5'}`}>
              {libelle}
              {v === 'notes' && notesATraiter > 0 && (
                <span title={`${notesATraiter} note${notesATraiter > 1 ? 's' : ''} à traiter`}
                  className="ml-2 px-1.5 py-0.5 rounded-full text-xs bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                  {notesATraiter}
                </span>
              )}
            </button>
          ))}
        </div>
        {vueListe === 'annuaire' && (
          <div className="p-6 rounded-2xl bg-white/90 dark:bg-white/5 shadow">
            <h2 className="text-xl font-semibold mb-1">Annuaire des prestataires TIC</h2>
            <AnnuairePrestataires gestionnaire={gestionnaire} />
          </div>
        )}
        {vueListe === 'notes' && (
          <div className="p-6 rounded-2xl bg-white/90 dark:bg-white/5 shadow">
            <h2 className="text-xl font-semibold mb-1">Mes notes</h2>
            <MesNotes onOuvrir={ouvrirNote} onChangement={compterNotes} />
          </div>
        )}
        {vueListe === 'registres' && (
          <ListeRegistres annees={annees} gestionnaire={gestionnaire} onOuvrir={ouvrirRegistre}
            onExporter={(a) => ouvrirRegistre(a, EXPORT)} onCreer={creerAnnee} onCloturer={cloturerAnnee} onRouvrir={rouvrirAnnee} />
        )}
      </div>
    );
  }

  return (
    <div>
    {/* Registre ouvert : retour à la liste, nom et statut */}
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
      <button type="button" onClick={retourListe}
        className="px-3 py-1.5 rounded-lg text-sm bg-white/80 dark:bg-white/5 shadow hover:bg-white dark:hover:bg-white/10 transition-colors">
        ← Tous les registres
      </button>
      <h2 className="text-lg font-semibold">Registre {annee}</h2>
      <span className={`px-2.5 py-0.5 rounded-full text-xs ${cloture
        ? 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200'
        : 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200'}`}>
        {cloture ? 'Clôturé' : 'Ouvert'}
      </span>
      {cloture && (
        <span className="text-sm opacity-70">
          Clôturé{courante.cloture_le ? ` le ${new Date(courante.cloture_le).toLocaleDateString('fr-FR')}` : ''} : consultation seule
        </span>
      )}
      <RechercheRegistre key={annee} annee={annee} onOuvrirLigne={ouvrirLigneTrouvee} onOuvrirTableau={ouvrirTableauFiltre} />
    </div>
    <div className="grid grid-cols-12 gap-6">
      <aside className="col-span-3">
        {/* Panneau fixe sous l'en-tête, avec sa propre barre de défilement si la liste dépasse l'écran */}
        <div ref={refPanneau} className="defilement-discret p-4 rounded-2xl bg-white/80 dark:bg-white/5 shadow sticky top-[calc(var(--entete)+1.5rem)] max-h-[calc(100vh_-_var(--entete)_-_6.5rem)] overflow-y-auto overscroll-contain">
          <h3 className="font-medium mb-1">Registre d'information</h3>
          <p className="text-xs opacity-60 mb-4">Règlement d'exécution (UE) 2024/2956</p>
          <button
            type="button"
            onClick={() => ouvrirSection(RAPPORT)}
            className={`w-full text-left px-3 py-2 mb-3 rounded-lg text-sm font-medium transition-colors ${
              active === RAPPORT ? 'bg-indigo-600 text-white' : 'bg-indigo-50 dark:bg-indigo-900/30 hover:bg-indigo-100'
            }`}
          >
            Rapport d'anomalies
          </button>
          <button
            type="button"
            onClick={() => ouvrirSection(IMPORT)}
            className={`w-full text-left px-3 py-2 mb-3 rounded-lg text-sm font-medium transition-colors ${
              active === IMPORT ? 'bg-indigo-600 text-white' : 'bg-indigo-50 dark:bg-indigo-900/30 hover:bg-indigo-100'
            }`}
          >
            Importer un fichier Excel
          </button>
          <ul className="space-y-1 list-none p-0 m-0">
            {SECTIONS.map((s) => (
              <li key={s.key}>
                <button
                  type="button"
                  onClick={() => ouvrirSection(s.key)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm flex justify-between gap-2 transition-colors ${
                    active === s.key ? 'bg-indigo-50 dark:bg-indigo-900/30' : 'hover:bg-gray-100/50 dark:hover:bg-gray-800/50'
                  }`}
                >
                  <span>
                    <span className="block">{s.title}</span>
                    <span className="block text-xs opacity-50">{s.code}</span>
                  </span>
                  <span className="text-xs self-center text-right">
                    {compteurs[s.key] !== undefined && compteurs[s.key] !== null && (
                      <span className="block opacity-60">{compteurs[s.key]}</span>
                    )}
                    {enAttente[s.key] > 0 && (
                      <span className="block whitespace-nowrap text-orange-700 dark:text-orange-300" title="Lignes importées en attente de correction">
                        {enAttente[s.key]} en attente
                      </span>
                    )}
                    {notesParSection.get(s.key) && (
                      <span className="block whitespace-nowrap text-amber-700 dark:text-amber-300"
                        title={titreNotes(notesParSection.get(s.key))}>
                        ✎ {notesParSection.get(s.key).total}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {lectureSeule && (
            <p className="mt-4 p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg text-xs">
              {cloture
                ? messageCloture(annee, gestionnaire)
                : 'Consultation seule : la saisie du registre est réservée aux gestionnaires du registre.'}
            </p>
          )}
        </div>
      </aside>

      <section className="col-span-9 p-6 rounded-2xl bg-white/90 dark:bg-white/5 shadow">
        {active === RAPPORT && <RapportAnomalies key={annee} annee={annee} onNaviguer={ouvrirSection} />}
        {active === EXPORT && <ExportAcpr key={annee} annee={annee} onOuvrirRapport={() => ouvrirSection(RAPPORT)} />}
        {active === IMPORT && (
          <ImportExcel key={annee} annee={annee} lectureSeule={lectureSeule} onTermine={chargerCompteurs} onOuvrirRapport={() => ouvrirSection(RAPPORT)} />
        )}
        {![RAPPORT, EXPORT, IMPORT].includes(active) && (
          <EditeurSection
            key={`${annee}|${section.key}|${anomalieCible?.reference ?? ''}|${anomalieCible?.message ?? ''}|${ligneCible ?? ''}|${rechercheCible}|${jetonCible}`}
            annee={annee}
            section={section}
            lectureSeule={lectureSeule}
            onChangement={chargerCompteurs}
            anomalie={anomalieCible}
            onRetourRapport={() => ouvrirSection(RAPPORT)}
            ligneAOuvrir={ligneCible}
            versLaNote={versLaNote}
            rechercheInitiale={rechercheCible}
          />
        )}
      </section>
    </div>
    </div>
  );
}

RegistreInformation.propTypes = {
  roleRegistre: PropTypes.oneOf(['gestionnaire', 'lecteur']),
};
