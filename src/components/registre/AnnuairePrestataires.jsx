// Annuaire des prestataires TIC : outil de travail du gestionnaire, distinct du registre
// d'information. Un prestataire y est saisi une fois pour toutes les années, avec des informations
// internes et un statut (actif, inactif, archivé). Rien n'est transmis à l'ACPR.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { supabase } from '../../supabaseClient';
import { ANNUAIRE, STATUTS_ANNUAIRE } from './registreConfig';
import { messageErreur } from './erreursBase';
import { chargerAnnuaire, filtrerParRecherche } from './donnees';
import { formulaireVide, versBase, versFormulaire } from './formulaire';
import Champ from './ChampFormulaire';
import ChampRecherche from './ChampRecherche';
import { amenerAuFormulaire, montrerLigne } from './defilement';

const CLASSES_STATUT = {
  actif: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200',
  inactif: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  archive: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200',
};
const LIBELLE_STATUT = Object.fromEntries(STATUTS_ANNUAIRE.map((s) => [s.value, s.label]));
const FILTRES = [['actif', 'Actifs'], ['inactif', 'Inactifs'], ['archive', 'Archivés'], ['', 'Tous']];
const cleCode = (p) => `${p.code}|${p.type_code}`;
const bouton = 'px-3 py-1 rounded-lg text-xs whitespace-nowrap transition-colors';

export default function AnnuairePrestataires({ gestionnaire }) {
  const [fiches, setFiches] = useState(null);
  const [presence, setPresence] = useState(new Map());
  const [erreur, setErreur] = useState('');
  const [filtre, setFiltre] = useState('actif');
  const [recherche, setRecherche] = useState('');
  const [edition, setEdition] = useState(null); // { original, valeurs }
  const [enregistrement, setEnregistrement] = useState(false);
  const refFormulaire = useRef(null);
  const [ficheAMontrer, setFicheAMontrer] = useState(null);
  // Formulaire amené à l'écran à son ouverture ; fiche retrouvée et surlignée à sa fermeture
  const jetonFormulaire = edition ? edition.original?.id ?? 'nouvelle' : null;
  useEffect(() => {
    if (jetonFormulaire) amenerAuFormulaire(refFormulaire.current);
  }, [jetonFormulaire]);
  useEffect(() => {
    if (!ficheAMontrer || edition) return;
    montrerLigne(ficheAMontrer);
    setFicheAMontrer(null);
  }, [ficheAMontrer, edition, fiches]);

  const charger = useCallback(async () => {
    const [{ data, error }, p] = await Promise.all([chargerAnnuaire(), supabase.rpc('ri_presence_prestataires')]);
    if (error) {
      setErreur(['42P01', 'PGRST205'].includes(error.code) || /prestataires_annuaire/.test(error.message ?? '')
        ? "L'annuaire n'est pas encore installé dans la base : la migration 20261014000000_annuaire_prestataires doit être appliquée."
        : messageErreur(error));
      setFiches([]);
      return;
    }
    setErreur('');
    setFiches(data);
    setPresence(new Map((p.data || []).map((x) => [cleCode(x), x.annees])));
  }, []);
  useEffect(() => {
    charger();
  }, [charger]);

  const compteurs = useMemo(() => Object.fromEntries(FILTRES.map(([v]) => [v, (fiches || []).filter((f) => !v || f.statut === v).length])), [fiches]);
  const parStatut = (fiches || []).filter((f) => !filtre || f.statut === filtre);
  const affichees = filtrerParRecherche(parStatut, recherche, (f) => [f.nom_latin, f.raison_sociale, f.code, f.type_code,
    f.pays_siege, f.responsable_interne, f.contact_nom, f.commentaire, (presence.get(cleCode(f)) || []).join(' ')]);

  const ouvrir = (fiche) => {
    setErreur('');
    setEdition({
      original: fiche,
      valeurs: fiche
        ? Object.fromEntries(ANNUAIRE.fields.map((f) => [f.name, versFormulaire(f, fiche[f.name])]))
        : formulaireVide(ANNUAIRE),
    });
  };

  const enregistrer = async () => {
    const manquants = ANNUAIRE.fields.filter((f) => f.required && !String(edition.valeurs[f.name] ?? '').trim());
    if (manquants.length) {
      setErreur(`Champs obligatoires manquants : ${manquants.map((f) => f.label).join(', ')}.`);
      return;
    }
    const payload = Object.fromEntries(ANNUAIRE.fields.map((f) => [f.name, versBase(f, edition.valeurs[f.name])]));
    setEnregistrement(true);
    const { data, error } = edition.original
      ? await supabase.from(ANNUAIRE.table).update(payload).eq('id', edition.original.id).select('id')
      : await supabase.from(ANNUAIRE.table).insert(payload).select('id');
    setEnregistrement(false);
    if (error) {
      setErreur(messageErreur(error));
      return;
    }
    // La fiche reste visible : le filtre suit son statut s'il ne l'affiche plus
    if (filtre && filtre !== payload.statut) setFiltre(payload.statut);
    setFicheAMontrer(data?.[0]?.id ?? edition.original?.id ?? null);
    setEdition(null);
    await charger();
  };

  const changerStatut = async (fiche, statut) => {
    const { error } = await supabase.from(ANNUAIRE.table).update({ statut }).eq('id', fiche.id);
    if (error) setErreur(messageErreur(error));
    await charger();
  };

  const supprimer = async (fiche) => {
    if (!globalThis.confirm(`Supprimer définitivement « ${fiche.nom_latin} » de l'annuaire ? Ses informations internes seront perdues. Les registres ne sont pas modifiés.`)) return;
    const { error } = await supabase.from(ANNUAIRE.table).delete().eq('id', fiche.id);
    if (error) setErreur(messageErreur(error));
    setEdition(null);
    await charger();
  };

  if (fiches === null) return <p className="text-sm opacity-70">Chargement de l&apos;annuaire…</p>;

  const lectureSeule = !gestionnaire;

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <p className="text-sm opacity-80 max-w-3xl">
          Outil de travail : chaque prestataire est saisi une fois, pour toutes les années. L&apos;annuaire n&apos;est pas
          transmis à l&apos;ACPR et ne fait pas partie du registre. Changer le statut d&apos;un prestataire ne modifie aucun
          registre ; pour l&apos;ajouter à un registre, utilisez « Ajouter depuis l&apos;annuaire » dans son tableau « Prestataires TIC ».
        </p>
        {!lectureSeule && !edition && (
          <button type="button" onClick={() => ouvrir(null)} className="px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors">
            + Ajouter un prestataire
          </button>
        )}
      </div>

      {erreur && <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-sm">{erreur}</div>}

      {edition && (
        <div ref={refFormulaire} className="apparition-formulaire mb-6 p-4 rounded-xl border dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50 scroll-mt-[calc(var(--entete)+1rem)]">
          <h4 className="font-medium mb-3">{edition.original ? edition.original.nom_latin : 'Nouveau prestataire'}</h4>
          <p className="text-xs font-medium uppercase tracking-wide opacity-60 mb-2">Identité</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {ANNUAIRE.identite.map((f) => (
              <Champ key={f.name} field={f} value={edition.valeurs[f.name] ?? ''} disabled={lectureSeule}
                onChange={(v) => setEdition((e) => ({ ...e, valeurs: { ...e.valeurs, [f.name]: v } }))} />
            ))}
          </div>
          <div className="mt-5 p-4 rounded-xl border border-dashed border-indigo-300 dark:border-indigo-700 bg-indigo-50/50 dark:bg-indigo-900/10">
            <p className="text-xs font-medium uppercase tracking-wide text-indigo-800 dark:text-indigo-200 mb-2">
              Informations internes — non transmises à l&apos;ACPR
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {ANNUAIRE.internes.map((f) => (
                <div key={f.name} className={f.type === 'textarea' ? 'md:col-span-2' : ''}>
                  <Champ field={f} value={edition.valeurs[f.name] ?? ''} disabled={lectureSeule}
                    onChange={(v) => setEdition((e) => ({ ...e, valeurs: { ...e.valeurs, [f.name]: v } }))} />
                </div>
              ))}
            </div>
          </div>
          <div className="mt-4 flex flex-wrap justify-between gap-2">
            <span>
              {!lectureSeule && edition.original?.statut === 'archive' && (
                <button type="button" onClick={() => supprimer(edition.original)}
                  className="px-4 py-2 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 hover:bg-red-100">
                  Supprimer définitivement
                </button>
              )}
            </span>
            <span className="flex gap-2">
              <button type="button" onClick={() => { setFicheAMontrer(edition.original?.id ?? null); setEdition(null); setErreur(''); }} className="px-4 py-2 rounded-lg bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 transition-colors">
                {lectureSeule ? 'Fermer' : 'Annuler'}
              </button>
              {!lectureSeule && (
                <button type="button" onClick={enregistrer} disabled={enregistrement} className="px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-50">
                  {enregistrement ? 'Enregistrement…' : 'Enregistrer'}
                </button>
              )}
            </span>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mb-3">
        {FILTRES.map(([v, libelle]) => (
          <button key={v || 'tous'} type="button" onClick={() => setFiltre(v)}
            className={`px-3 py-1 rounded-full text-sm ${v ? CLASSES_STATUT[v] : 'bg-gray-100 dark:bg-gray-800'} ${filtre === v ? 'ring-2 ring-indigo-500' : ''}`}>
            {libelle} ({compteurs[v]})
          </button>
        ))}
      </div>
      <ChampRecherche valeur={recherche} onChange={setRecherche} resultats={affichees.length} total={parStatut.length}
        placeholder="Rechercher un prestataire, un code, un responsable, un commentaire…" />

      {affichees.length === 0 ? (
        <p className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800 text-sm">
          {recherche.trim() ? `Aucun prestataire ne correspond à « ${recherche.trim()} ».` : 'Aucun prestataire dans cette catégorie.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left border-b dark:border-gray-700">
                <th className="py-2 pr-4 font-medium">Prestataire</th>
                <th className="py-2 pr-4 font-medium">Identifiant</th>
                <th className="py-2 pr-4 font-medium">Pays</th>
                <th className="py-2 pr-4 font-medium">Registres</th>
                <th className="py-2 pr-4 font-medium">Responsable interne</th>
                <th className="py-2 pr-4 font-medium">Statut</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {affichees.map((f) => {
                const annees = presence.get(cleCode(f)) || [];
                return (
                  <tr key={f.id} data-ligne={f.id} className="border-b dark:border-gray-800 align-top">
                    <td className="py-2 pr-4">
                      <span className="font-medium">{f.nom_latin}</span>
                      {f.raison_sociale !== f.nom_latin && <span className="block text-xs opacity-60">{f.raison_sociale}</span>}
                    </td>
                    <td className="py-2 pr-4 text-xs"><span className="opacity-60">{f.type_code}</span> {f.code}</td>
                    <td className="py-2 pr-4">{f.pays_siege}</td>
                    <td className="py-2 pr-4">
                      {annees.length
                        ? <span className="flex flex-wrap gap-1">{annees.map((a) => <span key={a} className="px-2 py-0.5 rounded-full text-xs bg-indigo-50 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-200">{a}</span>)}</span>
                        : <span className="text-xs opacity-50">Aucun registre</span>}
                    </td>
                    <td className="py-2 pr-4">{f.responsable_interne || <span className="opacity-40">—</span>}</td>
                    <td className="py-2 pr-4">
                      <span className={`px-2 py-0.5 rounded-full text-xs whitespace-nowrap ${CLASSES_STATUT[f.statut]}`}>{LIBELLE_STATUT[f.statut]}</span>
                    </td>
                    <td className="py-2 text-right whitespace-nowrap">
                      <button type="button" onClick={() => ouvrir(f)} className={`${bouton} bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 mr-2`}>
                        {lectureSeule ? 'Voir' : 'Modifier'}
                      </button>
                      {!lectureSeule && f.statut === 'actif' && (
                        <button type="button" onClick={() => changerStatut(f, 'inactif')} className={`${bouton} border dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 mr-2`}>Désactiver</button>
                      )}
                      {!lectureSeule && f.statut !== 'actif' && (
                        <button type="button" onClick={() => changerStatut(f, 'actif')} className={`${bouton} border dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 mr-2`}>
                          {f.statut === 'archive' ? 'Restaurer' : 'Activer'}
                        </button>
                      )}
                      {!lectureSeule && f.statut !== 'archive' && (
                        <button type="button" onClick={() => changerStatut(f, 'archive')} className={`${bouton} border dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700`}>Archiver</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

AnnuairePrestataires.propTypes = {
  gestionnaire: PropTypes.bool,
};
