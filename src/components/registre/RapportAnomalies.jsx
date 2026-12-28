// Rapport d'anomalies du registre d'information : règles de la base (ri_anomalies)
// et vérification des LEI auprès du GLEIF.
import { useCallback, useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { supabase } from '../../supabaseClient';
import { anomaliesGleif, collecterLei, interrogerGleif } from './gleif';
import { messageTechnique } from '../../utils/messageTechnique';
import { codeColonne, libelleColonne } from './libellesRegistre';
import { filtrerParRecherche } from './donnees';
import { chargerToutesAnomalies, compterGroupes, regrouperAnomalies, tableauDe } from './regroupementAnomalies';
import { SECTIONS } from './registreConfig';
import ChampRecherche from './ChampRecherche';

const GRAVITES = {
  bloquant: { label: 'Bloquant', classes: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
    sens: "information obligatoire manquante ou incohérente : à corriger avant l'export ACPR" },
  avertissement: { label: 'Avertissement', classes: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-200',
    sens: "incohérence probable : à vérifier, l'export reste possible" },
  information: { label: 'Information', classes: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200',
    sens: 'point d’attention ou bonne pratique, sans obligation' },
};

// Références lisibles : noms des prestataires, entités et fonctions à la place de leurs codes
async function chargerNoms(annee) {
  const [p, e, f] = await Promise.all([
    supabase.from('ri_prestataires').select('code, nom_latin').eq('annee', annee),
    supabase.from('ri_entites').select('lei, nom').eq('annee', annee),
    supabase.from('ri_fonctions').select('identifiant, nom').eq('annee', annee),
  ]);
  const noms = new Map();
  for (const x of e.data || []) noms.set(x.lei, x.nom);
  for (const x of p.data || []) noms.set(x.code, x.nom_latin);
  for (const x of f.data || []) noms.set(x.identifiant, `${x.identifiant} – ${x.nom}`);
  return noms;
}
const referenceLisible = (ref, noms) => (ref ? ref.split(' / ').map((part) => noms.get(part) ?? part).join(' · ') : '—');
const nombre = (n) => n.toLocaleString('fr-FR');
const pluriel = (n, mot, motPluriel = `${mot}s`) => `${nombre(n)} ${n > 1 ? motPluriel : mot}`;

// Bilan entre deux analyses : clé stable d'une ligne à corriger (sa gravité et l'objet visé ; le détail
// peut changer quand on la corrige en partie) et d'une ligne en attente d'import
const cleGroupe = (g) => `${g.gravite}|${g.cle}`;
const cleAttente = (a) => `attente|${a.rejet_id}`;
const CLE_PRECEDENTE = 'dora-anomalies-lignes-precedentes';
function lireStockage(cle) {
  try { return JSON.parse(sessionStorage.getItem(cle) ?? 'null'); } catch { return null; }
}
function ecrireStockage(cle, valeur) {
  try {
    if (valeur === null) sessionStorage.removeItem(cle); else sessionStorage.setItem(cle, JSON.stringify(valeur));
  } catch { /* stockage indisponible */ }
}

function messageErreurRapport(error) {
  const texte = `${error.message || ''} ${error.details || ''}`;
  if (error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(texte)) {
    return "Le rapport n'est pas encore installé dans la base : appliquez la migration 20261001000000_rapport_anomalies.sql.";
  }
  if (error.code === 'PGRST205' || /could not find the table/i.test(texte)) {
    return "Le registre n'est pas encore installé dans la base : appliquez la migration 20260930000000_registre_information.sql.";
  }
  return messageTechnique(error);
}

// Couleur du bilan de la vérification GLEIF : neutre (rien à vérifier), vert (tout est valide), orange (problèmes)
function couleurGleif(gleif) {
  if (gleif.nombre === 0) return 'bg-gray-100 dark:bg-gray-800';
  if (gleif.problemes === 0) return 'bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200';
  return 'bg-orange-50 dark:bg-orange-900/30 text-orange-800 dark:text-orange-200';
}

export default function RapportAnomalies({ annee, onNaviguer }) {
  const [anomaliesBase, setAnomaliesBase] = useState([]);
  const [anomaliesLei, setAnomaliesLei] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState('');
  const [filtre, setFiltre] = useState('');
  const [tableau, setTableau] = useState(''); // filtre par tableau du registre
  const [gleif, setGleif] = useState({ etat: 'jamais' }); // jamais | encours | fait | erreur
  const [noms, setNoms] = useState(new Map());
  // Deux listes séparées : anomalies de ce qui est dans le registre, lignes d'import en attente
  // Onglet mémorisé pour la session : on le retrouve en revenant au rapport après « Compléter la ligne »
  const [vue, setVue] = useState(() => {
    try { return sessionStorage.getItem('dora-anomalies-vue') === 'attente' ? 'attente' : 'registre'; } catch { return 'registre'; }
  });
  const changerVue = (v) => {
    setVue(v);
    try { sessionStorage.setItem('dora-anomalies-vue', v); } catch { /* stockage indisponible */ }
  };
  const [enAttente, setEnAttente] = useState([]);
  const [bilan, setBilan] = useState(null);
  const [recherche, setRecherche] = useState(''); // { corrigees, nouvelles: Set } depuis l'analyse précédente

  const analyser = useCallback(async () => {
    setChargement(true);
    setErreur('');
    // Toutes les anomalies du registre, et à part les lignes en attente d'import (rejet_id renseigné)
    const [registre, attente, n] = await Promise.all([
      chargerToutesAnomalies(annee),
      chargerToutesAnomalies(annee, { attente: true }),
      chargerNoms(annee),
    ]);
    setNoms(n);
    const echec = [registre, attente].find((r) => r.error);
    if (echec) {
      setErreur(messageErreurRapport(echec.error));
      setAnomaliesBase([]);
      setEnAttente([]);
    } else {
      setAnomaliesBase(registre.data);
      setEnAttente(attente.data);
      // Bilan par rapport à l'analyse précédente de la session, en lignes à corriger
      const cles = [...regrouperAnomalies(registre.data).map(cleGroupe), ...attente.data.map(cleAttente)];
      const precedentes = lireStockage(`${CLE_PRECEDENTE}-${annee}`);
      if (Array.isArray(precedentes)) {
        const avant = new Set(precedentes);
        const maintenant = new Set(cles);
        setBilan({
          corrigees: precedentes.filter((c) => !maintenant.has(c)).length,
          nouvelles: new Set(cles.filter((c) => !avant.has(c))),
        });
      } else setBilan(null);
      ecrireStockage(`${CLE_PRECEDENTE}-${annee}`, cles);
    }
    setChargement(false);
  }, [annee]);

  useEffect(() => {
    analyser();
  }, [analyser]);

  const verifierGleif = async () => {
    changerVue('registre');
    setGleif({ etat: 'encours' });
    try {
      const refs = await collecterLei(annee);
      const trouves = await interrogerGleif(refs.map((r) => r.lei));
      const resultat = anomaliesGleif(refs, trouves);
      setAnomaliesLei(resultat);
      setGleif({
        etat: 'fait',
        nombre: new Set(refs.map((r) => r.lei)).size,
        problemes: resultat.length,
        date: new Date(),
      });
    } catch (e) {
      setAnomaliesLei([]);
      setGleif({
        etat: 'erreur',
        message: e instanceof TypeError
          ? "Le GLEIF n'est pas joignable depuis ce poste (réseau ou pare-feu de l'entreprise ?). Les LEI n'ont pas été vérifiés."
          : `Vérification impossible : ${e.message}`,
      });
    }
  };

  // Une entrée par ligne du registre, qui réunit toutes ses anomalies (GLEIF compris)
  const groupes = useMemo(() => regrouperAnomalies([...anomaliesBase, ...anomaliesLei]), [anomaliesBase, anomaliesLei]);
  const compteurs = useMemo(() => compterGroupes(groupes), [groupes]);
  const total = groupes.length;
  const totalAnomalies = anomaliesBase.length + anomaliesLei.length;
  const totalEnAttente = enAttente.length;
  const parGravite = filtre ? groupes.filter((g) => g.gravite === filtre) : groupes;
  // Recherche : gravité, champ concerné, ligne concernée (noms et codes) et texte de l'anomalie
  const textesAnomalie = (a) => [GRAVITES[a.gravite]?.label, libelleColonne(a.modele, a.colonne), codeColonne(a.modele, a.colonne),
    referenceLisible(a.reference, noms), a.reference, a.message, a.source];
  // Filtre par tableau : les compteurs de chaque tableau tiennent compte de la gravité choisie
  const parTableau = (liste) => (tableau ? liste.filter((x) => tableauDe(x) === tableau) : liste);
  const affichees = filtrerParRecherche(parTableau(parGravite), recherche, (g) => [g.type, ...g.anomalies.flatMap(textesAnomalie)]);
  const attenteAffichees = filtrerParRecherche(parTableau(enAttente), recherche, textesAnomalie);
  const filtreTableaux = (liste) => {
    const comptes = liste.reduce((m, x) => m.set(tableauDe(x), (m.get(tableauDe(x)) ?? 0) + 1), new Map());
    const presents = SECTIONS.filter((t) => comptes.has(t.key));
    if (presents.length < 2 && !tableau) return null;
    const pastille = (actif) => `px-3 py-1 rounded-full text-xs transition-colors ${actif
      ? 'bg-indigo-600 text-white' : 'bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700'}`;
    return (
      <div className="flex flex-wrap items-center gap-2 mb-3" aria-label="Filtrer par tableau">
        <span className="text-xs opacity-60 mr-1">Tableau :</span>
        <button type="button" onClick={() => setTableau('')} className={pastille(!tableau)} aria-pressed={!tableau}>
          Tous <span className="opacity-70">{nombre(liste.length)}</span>
        </button>
        {presents.map((t) => (
          <button key={t.key} type="button" onClick={() => setTableau(tableau === t.key ? '' : t.key)}
            className={pastille(tableau === t.key)} aria-pressed={tableau === t.key} title={t.code}>
            {t.title} <span className="opacity-70">{nombre(comptes.get(t.key))}</span>
          </button>
        ))}
        {tableau && !comptes.has(tableau) && (
          <button type="button" onClick={() => setTableau('')} className={pastille(true)} aria-pressed>
            {SECTIONS.find((t) => t.key === tableau)?.title} <span className="opacity-70">0</span>
          </button>
        )}
      </div>
    );
  };
  const aucunResultat = (
    <p className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm">
      {recherche.trim() ? `Aucune anomalie ne correspond à « ${recherche.trim()} ».` : 'Aucune anomalie pour ces filtres.'}
    </p>
  );

  const tableauAnomalies = (liste) => (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left border-b dark:border-gray-700">
            <th className="py-2 pr-4 font-medium">Gravité</th>
            <th className="py-2 pr-4 font-medium">Champ concerné</th>
            <th className="py-2 pr-4 font-medium">Ligne concernée</th>
            <th className="py-2 pr-4 font-medium">Anomalie</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {liste.map((a) => (
            <tr key={a.rejet_id || `${a.source || 'base'}|${a.modele}|${a.colonne}|${a.reference}|${a.message}`} className="border-b dark:border-gray-800 align-top">
              <td className="py-2 pr-4">
                <span className={`px-2 py-0.5 rounded-full text-xs whitespace-nowrap ${GRAVITES[a.gravite].classes}`}>{GRAVITES[a.gravite].label}</span>
                {bilan?.nouvelles.has(cleAttente(a)) && (
                  <span className="block mt-1 w-fit px-2 py-0.5 rounded-full text-xs whitespace-nowrap bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200">Nouvelle</span>
                )}
              </td>
              <td className="py-2 pr-4 text-xs">
                <span className="font-medium">{libelleColonne(a.modele, a.colonne) ?? codeColonne(a.modele, a.colonne)}</span>
                <span className="block opacity-50">{codeColonne(a.modele, a.colonne)}</span>
                {a.source && <span className="block opacity-60">{a.source}</span>}
              </td>
              <td className="py-2 pr-4 text-xs break-words" title={a.reference || undefined}>{referenceLisible(a.reference, noms)}</td>
              <td className="py-2 pr-4">{a.message}</td>
              <td className="py-2 text-right">
                {a.section && (
                  <button onClick={() => onNaviguer(a.section, a)} className="px-3 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                    {a.rejet_id ? 'Compléter la ligne' : 'Aller au tableau'}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const badge = (gravite) => (
    <span className={`px-2 py-0.5 rounded-full text-xs whitespace-nowrap ${GRAVITES[gravite].classes}`}>{GRAVITES[gravite].label}</span>
  );
  const champ = (a) => (
    <>
      <span className="font-medium">{libelleColonne(a.modele, a.colonne) ?? codeColonne(a.modele, a.colonne)}</span>
      <span className="opacity-50"> ({codeColonne(a.modele, a.colonne)})</span>
    </>
  );
  const tableauGroupes = (liste) => (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left border-b dark:border-gray-700">
            <th className="py-2 pr-4 font-medium">Gravité</th>
            <th className="py-2 pr-4 font-medium">Ligne concernée</th>
            <th className="py-2 pr-4 font-medium">Anomalies</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {liste.map((g) => {
            const principale = g.navigation;
            return (
              <tr key={g.cle} className="border-b dark:border-gray-800 align-top">
                <td className="py-3 pr-4">
                  {badge(g.gravite)}
                  {bilan?.nouvelles.has(cleGroupe(g)) && (
                    <span className="block mt-1 w-fit px-2 py-0.5 rounded-full text-xs whitespace-nowrap bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200">Nouvelle</span>
                  )}
                </td>
                <td className="py-3 pr-4 text-xs w-64">
                  <span className="block font-medium text-sm">{g.type}</span>
                  <span className="block break-words opacity-80" title={g.reference || undefined}>{referenceLisible(g.reference, noms)}</span>
                </td>
                <td className="py-3 pr-4">
                  {g.anomalies.length > 1 && (
                    <p className="text-xs opacity-60 mb-1">{g.anomalies.length} points à corriger</p>
                  )}
                  <ul className={`list-none p-0 m-0 ${g.anomalies.length > 1 ? 'space-y-2' : ''}`}>
                    {g.anomalies.map((a) => {
                      const ailleurs = a.section && principale && a.section !== principale.section;
                      return (
                        <li key={`${a.source || 'base'}|${a.modele}|${a.colonne}|${a.message}`}
                          className={g.anomalies.length > 1 ? 'pl-3 border-l-2 border-gray-200 dark:border-gray-700' : ''}>
                          <span className="text-xs">
                            {champ(a)}
                            {a.gravite !== g.gravite && <span className="ml-2">{badge(a.gravite)}</span>}
                            {a.source && <span className="ml-2 opacity-60">{a.source}</span>}
                          </span>
                          <span className="block">{a.message}</span>
                          {ailleurs && (
                            <button onClick={() => onNaviguer(a.section, a)} className="mt-0.5 text-xs text-indigo-700 dark:text-indigo-300 hover:underline">
                              Corriger dans « {libelleColonne(a.modele, null) ?? a.modele} » →
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </td>
                <td className="py-3 text-right">
                  {principale && (
                    <button onClick={() => onNaviguer(principale.section, principale)} className="px-3 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                      Aller au tableau
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div>
      <div className="flex items-start justify-between gap-4 mb-4">
        <div>
          <h3 className="text-xl font-semibold">Rapport d'anomalies du registre {annee}</h3>
          <p className="text-sm opacity-80 mt-1">
            Contrôles du règlement 2024/2956 et des règles de validation de l'EBA qui portent sur
            plusieurs tableaux. Les contrôles de format sont déjà appliqués à la saisie.
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <button onClick={analyser} disabled={chargement} className="px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-50">
            {chargement ? 'Analyse…' : 'Relancer l’analyse'}
          </button>
          <button onClick={verifierGleif} disabled={gleif.etat === 'encours'} className="px-4 py-2 rounded-lg bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 transition-colors disabled:opacity-50">
            {gleif.etat === 'encours' ? 'Vérification…' : 'Vérifier les LEI (GLEIF)'}
          </button>
        </div>
      </div>

      {erreur && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-sm">{erreur}</div>
      )}
      {!chargement && !erreur && bilan && (bilan.corrigees > 0 || bilan.nouvelles.size > 0) && (
        <div className="mb-4 p-3 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 text-indigo-900 dark:text-indigo-100 text-sm">
          <p className="font-medium">
            Depuis la dernière analyse : {pluriel(bilan.corrigees, 'anomalie corrigée', 'anomalies corrigées')}
            {bilan.nouvelles.size > 0 && `, ${pluriel(bilan.nouvelles.size, 'nouvelle', 'nouvelles')} (marquée${bilan.nouvelles.size > 1 ? 's' : ''} « Nouvelle »)`}.
          </p>
          {bilan.nouvelles.size > 0 && (
            <p className="mt-1 opacity-80">
              Les nouvelles anomalies découlent en général des lignes ajoutées ou complétées : par exemple, un
              service qui soutient une fonction critique rend d'autres informations obligatoires et demande une
              évaluation. Ces obligations existaient déjà, elles ne pouvaient simplement pas être contrôlées avant.
            </p>
          )}
        </div>
      )}

      {!chargement && !erreur && (
        <div role="tablist" aria-label="Contenu du rapport" className="flex gap-1 mb-4 border-b dark:border-gray-700">
          {[
            ['registre', 'Anomalies du registre', total],
            ['attente', 'Lignes en attente d’import', totalEnAttente],
          ].map(([cle, libelle, n]) => (
            <button key={cle} type="button" role="tab" aria-selected={vue === cle} onClick={() => changerVue(cle)}
              className={`px-4 py-2 -mb-px border-b-2 text-sm transition-colors ${
                vue === cle ? 'border-indigo-600 text-indigo-700 dark:text-indigo-300 font-medium' : 'border-transparent opacity-70 hover:opacity-100'
              }`}>
              {libelle}
              <span className={`ml-2 px-2 py-0.5 rounded-full text-xs ${
                cle === 'attente' && n > 0 ? 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200' : 'bg-gray-100 dark:bg-gray-800'
              }`}>{nombre(n)}</span>
            </button>
          ))}
        </div>
      )}

      {chargement && <p className="text-sm opacity-70">Analyse du registre…</p>}

      {!chargement && !erreur && vue === 'registre' && (
        <>
          {gleif.etat === 'erreur' && (
            <div className="mb-4 p-3 rounded-lg bg-yellow-50 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-200 text-sm">{gleif.message}</div>
          )}
          {gleif.etat === 'fait' && (
            <div className={`mb-4 p-3 rounded-lg text-sm ${couleurGleif(gleif)}`}>
              <p className="font-medium">
                {gleif.nombre === 0 && 'Vérification GLEIF : aucun LEI à vérifier pour le moment.'}
                {gleif.nombre > 0 && gleif.problemes === 0
                  && `Vérification GLEIF : les ${gleif.nombre} LEI du registre sont valides et actifs.`}
                {gleif.nombre > 0 && gleif.problemes > 0
                  && `Vérification GLEIF : ${gleif.problemes} problème(s) sur ${gleif.nombre} LEI vérifiés, listés ci-dessous avec la mention « GLEIF ».`}
              </p>
              <p className="text-xs opacity-80 mt-1">
                {gleif.nombre === 0
                  ? "Renseignez d'abord l'entité tenant le registre, les entités et les prestataires identifiés par un LEI."
                  : `Vérifié le ${gleif.date.toLocaleString('fr-FR')} auprès de la base publique du GLEIF.`}
              </p>
            </div>
          )}

          <div className="flex flex-wrap gap-2 mb-2">
            <button onClick={() => setFiltre('')} className={`px-3 py-1 rounded-full text-sm ${filtre === '' ? 'ring-2 ring-indigo-500' : ''} bg-gray-100 dark:bg-gray-800`}>
              Toutes ({nombre(total)})
            </button>
            {Object.entries(GRAVITES).map(([cle, g]) => (
              <button key={cle} onClick={() => setFiltre(cle)} className={`px-3 py-1 rounded-full text-sm ${g.classes} ${filtre === cle ? 'ring-2 ring-indigo-500' : ''}`}>
                {g.label} ({nombre(compteurs[cle])})
              </button>
            ))}
          </div>
          <p className="mb-2 text-xs opacity-80">
            Une anomalie par ligne du registre (contrat, service, prestataire…) : elle réunit tous les points à corriger
            sur cette ligne et prend la gravité la plus forte d'entre eux
            {totalAnomalies > total && ` (${pluriel(totalAnomalies, 'point')} au total)`}.
          </p>
          <ul className="mb-4 text-xs opacity-80 space-y-0.5">
            {Object.entries(GRAVITES).map(([cle, g]) => (
              <li key={cle}><span className="font-medium">{g.label}</span> : {g.sens}.</li>
            ))}
          </ul>
          {groupes.length === 0 ? (
            <p className="p-4 rounded-lg bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200 text-sm">
              Aucune anomalie dans le registre.{gleif.etat !== 'fait' && ' Pensez à vérifier aussi les LEI auprès du GLEIF.'}
            </p>
          ) : (
            <>
              {filtreTableaux(parGravite)}
              <ChampRecherche valeur={recherche} onChange={setRecherche} resultats={affichees.length} total={parTableau(parGravite).length}
                placeholder="Rechercher un contrat, un prestataire, un champ, un mot du message…" />
              {affichees.length === 0 ? aucunResultat : tableauGroupes(affichees)}
            </>
          )}
        </>
      )}

      {!chargement && !erreur && vue === 'attente' && (
        <>
          <p className="mb-4 text-sm opacity-80">
            Lignes de vos fichiers Excel qui n'ont pas pu entrer dans le registre (valeur illisible, champ
            obligatoire vide, prestataire ou contrat inconnu…). Elles ne figurent dans aucun tableau tant
            qu'elles ne sont pas complétées, et bloquent l'export pour l'ACPR. Ouvrez chacune pour la
            compléter et l'enregistrer, ou l'écarter.
          </p>
          {enAttente.length === 0 ? (
            <p className="p-4 rounded-lg bg-green-50 dark:bg-green-900/30 text-green-800 dark:text-green-200 text-sm">
              Aucune ligne importée en attente.
            </p>
          ) : (
            <>
              {filtreTableaux(enAttente)}
              <ChampRecherche valeur={recherche} onChange={setRecherche} resultats={attenteAffichees.length} total={parTableau(enAttente).length}
                placeholder="Rechercher un contrat, un prestataire, un onglet, un mot du motif…" />
              {attenteAffichees.length === 0 ? aucunResultat : tableauAnomalies(attenteAffichees)}
            </>
          )}
        </>
      )}
    </div>
  );
}

RapportAnomalies.propTypes = {
  annee: PropTypes.number.isRequired,
  onNaviguer: PropTypes.func.isRequired,
};
